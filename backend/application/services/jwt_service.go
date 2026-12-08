package services

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/agopalakrishnan/teams360/backend/pkg/logger"
	"github.com/golang-jwt/jwt/v5"
)

// JWTService handles JWT token generation and validation
type JWTService struct {
	secretKey          []byte
	accessTokenExpiry  time.Duration
	refreshTokenExpiry time.Duration
	issuer             string
}

// TokenClaims represents the JWT claims structure
type TokenClaims struct {
	UserID         string   `json:"userId"`
	Username       string   `json:"username"`
	Email          string   `json:"email"`
	HierarchyLevel string   `json:"hierarchyLevel"`
	TeamIDs        []string `json:"teamIds"`
	// Active context chosen after sign-in. Empty means none was selected.
	// These are signed, but they are only a hint: every request is still
	// checked against the database (see middleware.TeamLeadMiddleware).
	ActiveType   string `json:"activeType,omitempty"`
	ActiveTeamID string `json:"activeTeamId,omitempty"`
	ActiveRole   string `json:"activeRole,omitempty"`
	jwt.RegisteredClaims
}

// ActiveContext is the team/role context a session was opened in.
// The zero value means no context has been selected.
type ActiveContext struct {
	Type   string
	TeamID string
	Role   string
}

// RefreshTokenClaims represents refresh token claims (minimal info)
type RefreshTokenClaims struct {
	UserID       string `json:"userId"`
	TokenType    string `json:"tokenType"`
	ActiveType   string `json:"activeType,omitempty"`
	ActiveTeamID string `json:"activeTeamId,omitempty"`
	ActiveRole   string `json:"activeRole,omitempty"`
	jwt.RegisteredClaims
}

// TokenPair contains both access and refresh tokens
type TokenPair struct {
	AccessToken  string `json:"accessToken"`
	RefreshToken string `json:"refreshToken"`
	ExpiresIn    int64  `json:"expiresIn"` // Access token expiry in seconds
}

var (
	ErrInvalidToken     = errors.New("invalid token")
	ErrExpiredToken     = errors.New("token has expired")
	ErrInvalidTokenType = errors.New("invalid token type")
	ErrTokenRevoked     = errors.New("token has been revoked")
)

// NewJWTService creates a new JWT service
func NewJWTService() *JWTService {
	log := logger.Get()

	// Get secret from environment or generate a secure default for development
	secret := os.Getenv("JWT_SECRET")
	if secret == "" {
		// Generate random secret for development (NOT for production!)
		randomBytes := make([]byte, 32)
		rand.Read(randomBytes)
		secret = base64.StdEncoding.EncodeToString(randomBytes)
		log.Security("config_warning").Details("Using randomly generated JWT_SECRET - set JWT_SECRET env var for production").Log()
	}

	// Get expiry durations from environment or use defaults
	accessExpiry := 15 * time.Minute    // Short-lived access token
	refreshExpiry := 7 * 24 * time.Hour // 7 days refresh token

	if envAccessExpiry := os.Getenv("JWT_ACCESS_EXPIRY"); envAccessExpiry != "" {
		if d, err := time.ParseDuration(envAccessExpiry); err == nil {
			accessExpiry = d
		}
	}

	if envRefreshExpiry := os.Getenv("JWT_REFRESH_EXPIRY"); envRefreshExpiry != "" {
		if d, err := time.ParseDuration(envRefreshExpiry); err == nil {
			refreshExpiry = d
		}
	}

	issuer := os.Getenv("JWT_ISSUER")
	if issuer == "" {
		issuer = "teams360"
	}

	return &JWTService{
		secretKey:          []byte(secret),
		accessTokenExpiry:  accessExpiry,
		refreshTokenExpiry: refreshExpiry,
		issuer:             issuer,
	}
}

// GenerateTokenPair creates both access and refresh tokens for a user
func (s *JWTService) GenerateTokenPair(ctx context.Context, userID, username, email, hierarchyLevel string, teamIDs []string) (*TokenPair, error) {
	return s.GenerateContextTokenPair(ctx, userID, username, email, hierarchyLevel, teamIDs, ActiveContext{})
}

// GenerateContextTokenPair creates tokens bound to an active team/role context.
// The caller must have validated the context against the database and must pass
// the effective level and team IDs for that context, not the user's global ones.
func (s *JWTService) GenerateContextTokenPair(ctx context.Context, userID, username, email, hierarchyLevel string, teamIDs []string, active ActiveContext) (*TokenPair, error) {
	now := time.Now()

	// Generate access token
	accessTokenClaims := TokenClaims{
		UserID:         userID,
		Username:       username,
		Email:          email,
		HierarchyLevel: hierarchyLevel,
		TeamIDs:        teamIDs,
		ActiveType:     active.Type,
		ActiveTeamID:   active.TeamID,
		ActiveRole:     active.Role,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(now.Add(s.accessTokenExpiry)),
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now),
			Issuer:    s.issuer,
			Subject:   userID,
		},
	}

	accessToken := jwt.NewWithClaims(jwt.SigningMethodHS256, accessTokenClaims)
	accessTokenString, err := accessToken.SignedString(s.secretKey)
	if err != nil {
		return nil, fmt.Errorf("failed to sign access token: %w", err)
	}

	// Generate refresh token (minimal claims for security)
	refreshTokenClaims := RefreshTokenClaims{
		UserID:       userID,
		TokenType:    "refresh",
		ActiveType:   active.Type,
		ActiveTeamID: active.TeamID,
		ActiveRole:   active.Role,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(now.Add(s.refreshTokenExpiry)),
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now),
			Issuer:    s.issuer,
			Subject:   userID,
		},
	}

	refreshToken := jwt.NewWithClaims(jwt.SigningMethodHS256, refreshTokenClaims)
	refreshTokenString, err := refreshToken.SignedString(s.secretKey)
	if err != nil {
		return nil, fmt.Errorf("failed to sign refresh token: %w", err)
	}

	return &TokenPair{
		AccessToken:  accessTokenString,
		RefreshToken: refreshTokenString,
		ExpiresIn:    int64(s.accessTokenExpiry.Seconds()),
	}, nil
}

// ValidateAccessToken validates an access token and returns the claims
func (s *JWTService) ValidateAccessToken(tokenString string) (*TokenClaims, error) {
	token, err := jwt.ParseWithClaims(tokenString, &TokenClaims{}, func(token *jwt.Token) (interface{}, error) {
		if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
		}
		return s.secretKey, nil
	})

	if err != nil {
		if errors.Is(err, jwt.ErrTokenExpired) {
			return nil, ErrExpiredToken
		}
		return nil, ErrInvalidToken
	}

	claims, ok := token.Claims.(*TokenClaims)
	if !ok || !token.Valid {
		return nil, ErrInvalidToken
	}

	return claims, nil
}

// ValidateRefreshToken validates a refresh token and returns the user ID
func (s *JWTService) ValidateRefreshToken(tokenString string) (string, error) {
	userID, _, err := s.ValidateRefreshTokenContext(tokenString)
	return userID, err
}

// ValidateRefreshTokenContext validates a refresh token and returns the user ID
// together with the context the session was opened in (zero if none).
func (s *JWTService) ValidateRefreshTokenContext(tokenString string) (string, ActiveContext, error) {
	token, err := jwt.ParseWithClaims(tokenString, &RefreshTokenClaims{}, func(token *jwt.Token) (interface{}, error) {
		if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
		}
		return s.secretKey, nil
	})

	if err != nil {
		if errors.Is(err, jwt.ErrTokenExpired) {
			return "", ActiveContext{}, ErrExpiredToken
		}
		return "", ActiveContext{}, ErrInvalidToken
	}

	claims, ok := token.Claims.(*RefreshTokenClaims)
	if !ok || !token.Valid {
		return "", ActiveContext{}, ErrInvalidToken
	}

	// Verify token type
	if claims.TokenType != "refresh" {
		return "", ActiveContext{}, ErrInvalidTokenType
	}

	return claims.UserID, ActiveContext{Type: claims.ActiveType, TeamID: claims.ActiveTeamID, Role: claims.ActiveRole}, nil
}

// RefreshAccessToken generates a new access token using a valid refresh token
func (s *JWTService) RefreshAccessToken(ctx context.Context, refreshTokenString string, userID, username, email, hierarchyLevel string, teamIDs []string) (string, error) {
	// Validate refresh token
	tokenUserID, err := s.ValidateRefreshToken(refreshTokenString)
	if err != nil {
		return "", err
	}

	// Verify user ID matches
	if tokenUserID != userID {
		return "", ErrInvalidToken
	}

	return s.IssueAccessToken(userID, username, email, hierarchyLevel, teamIDs, ActiveContext{})
}

// IssueAccessToken signs a new access token. The caller has already validated
// the refresh token and the active context against the database.
func (s *JWTService) IssueAccessToken(userID, username, email, hierarchyLevel string, teamIDs []string, active ActiveContext) (string, error) {
	now := time.Now()
	accessTokenClaims := TokenClaims{
		UserID:         userID,
		Username:       username,
		Email:          email,
		HierarchyLevel: hierarchyLevel,
		TeamIDs:        teamIDs,
		ActiveType:     active.Type,
		ActiveTeamID:   active.TeamID,
		ActiveRole:     active.Role,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(now.Add(s.accessTokenExpiry)),
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now),
			Issuer:    s.issuer,
			Subject:   userID,
		},
	}

	accessToken := jwt.NewWithClaims(jwt.SigningMethodHS256, accessTokenClaims)
	accessTokenString, err := accessToken.SignedString(s.secretKey)
	if err != nil {
		return "", fmt.Errorf("failed to sign access token: %w", err)
	}

	return accessTokenString, nil
}
