package dto

// LoginRequest represents the login credentials
type LoginRequest struct {
	Username string `json:"username" binding:"required"`
	Password string `json:"password" binding:"required"`
} //@name LoginRequest

// LoginResponse represents the successful login response with JWT tokens
type LoginResponse struct {
	User         UserDTO `json:"user"`
	AccessToken  string  `json:"accessToken"`
	RefreshToken string  `json:"refreshToken"`
	ExpiresIn    int64   `json:"expiresIn"` // Access token expiry in seconds
} //@name LoginResponse

// RefreshTokenRequest represents a token refresh request
type RefreshTokenRequest struct {
	RefreshToken string `json:"refreshToken" binding:"required"`
} //@name RefreshTokenRequest

// RefreshTokenResponse represents a token refresh response
type RefreshTokenResponse struct {
	AccessToken string `json:"accessToken"`
	ExpiresIn   int64  `json:"expiresIn"` // Access token expiry in seconds
} //@name RefreshTokenResponse

// UserDTO represents user data transfer object
type UserDTO struct {
	ID             string   `json:"id"`
	Username       string   `json:"username"`
	Email          string   `json:"email"`
	FullName       string   `json:"fullName"`
	HierarchyLevel string   `json:"hierarchyLevel"`
	TeamIds        []string `json:"teamIds"`
	CanTakeSurvey  bool     `json:"canTakeSurvey"`
} //@name UserDTO

// ForgotPasswordRequest represents a forgot password request
type ForgotPasswordRequest struct {
	Email string `json:"email" binding:"required"`
} //@name ForgotPasswordRequest

// ResetPasswordRequest represents a password reset request
type ResetPasswordRequest struct {
	Token       string `json:"token" binding:"required"`
	NewPassword string `json:"newPassword" binding:"required"`
} //@name ResetPasswordRequest

// PublicSSOConfig is the SSO block of the public app configuration.
type PublicSSOConfig struct {
	ClientID     string `json:"clientId"`
	AuthorizeURL string `json:"authorizeUrl"`
	RedirectURI  string `json:"redirectUri"`
	Scopes       string `json:"scopes"`
} //@name PublicSSOConfig

// PublicConfigResponse is the unauthenticated app configuration served at
// GET /config. SSO is null when OAUTH_CLIENT_ID is not set on the server.
type PublicConfigResponse struct {
	AppEnv      string           `json:"appEnv"`
	CompanyName string           `json:"companyName"`
	LogoURL     string           `json:"logoURL"`
	SSO         *PublicSSOConfig `json:"sso"`
} //@name PublicConfigResponse

// ContextDTO is one team/role choice offered after sign-in.
type ContextDTO struct {
	Type     string `json:"type"` // "team" or "org"
	TeamID   string `json:"teamId,omitempty"`
	TeamName string `json:"teamName,omitempty"`
	Role     string `json:"role"`    // "lead", "member" or "org"
	LevelID  string `json:"levelId"` // effective hierarchy level of the session
} //@name ContextDTO

// ContextsResponse lists the contexts the signed-in user may open.
type ContextsResponse struct {
	Contexts []ContextDTO `json:"contexts"`
	Active   *ContextDTO  `json:"active,omitempty"`
} //@name ContextsResponse

// SelectContextRequest names the team to open. Role is optional and only an
// assertion: the server derives the role itself and rejects a mismatch.
type SelectContextRequest struct {
	Type   string `json:"type" binding:"required"`
	TeamID string `json:"teamId"`
	Role   string `json:"role"`
} //@name SelectContextRequest

// SelectContextResponse carries tokens bound to the chosen context. User.HierarchyLevel
// and User.TeamIds are the effective values for that context.
type SelectContextResponse struct {
	User         UserDTO    `json:"user"`
	Context      ContextDTO `json:"context"`
	AccessToken  string     `json:"accessToken"`
	RefreshToken string     `json:"refreshToken"`
	ExpiresIn    int64      `json:"expiresIn"`
} //@name SelectContextResponse
