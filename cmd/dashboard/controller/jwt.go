package controller

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"
	"time"

	jwt "github.com/appleboy/gin-jwt/v2"
	"github.com/gin-gonic/gin"
	"github.com/goccy/go-json"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"github.com/nezhahq/nezha/cmd/dashboard/controller/waf"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/pkg/idcodec"
	"github.com/nezhahq/nezha/pkg/utils"
	"github.com/nezhahq/nezha/service/singleton"
)

const (
	jwtClaimBackendGate = "backendGate"
	jwtClaimUserID      = "uid"
	jwtClaimKeyID       = "keyId"
	jwtKeyIDBytes       = 32
	endedSessionKey     = "endedJWTSession"
)

func uaHash(c *gin.Context) string {
	sum := sha256.Sum256([]byte(c.Request.UserAgent()))
	return hex.EncodeToString(sum[:])
}

func issueJWTSession(c *gin.Context, user *model.User, jwtTimeoutHours int) (map[string]interface{}, error) {
	keyID, err := utils.GenerateRandomString(jwtKeyIDBytes)
	if err != nil {
		return nil, err
	}
	// encodedUID is reversible Sqids obfuscation keyed by JWTSecretKey, NOT
	// a one-way hash. It exists to defeat enumeration on the wire, not to
	// keep the uid confidential — see L2 note in idcodec docs.
	encodedUID, err := idcodec.Encode(user.ID)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	sess := model.JWTSession{
		KeyID:        keyID,
		UserID:       user.ID,
		IP:           c.GetString(model.CtxKeyRealIPStr),
		UAHash:       uaHash(c),
		TokenVersion: user.TokenVersion,
		ExpiresAt:    backendSessionDeadline(c, now.Add(time.Hour*time.Duration(jwtTimeoutHours)), true),
		CreatedAt:    now,
		LastUsedAt:   now,
	}
	if err := singleton.DB.Create(&sess).Error; err != nil {
		return nil, err
	}
	auditLogin(c, user.ID, "success")
	cfg := currentBackendAccessConfig()
	return map[string]interface{}{
		jwtClaimBackendGate: cfg.Hash != "" && (validBackendCookie(c, cfg) || !backendPasswordRequiredAt(cfg, now)),
		jwtClaimUserID:      encodedUID,
		jwtClaimKeyID:       keyID,
	}, nil
}

func initParams() *jwt.GinJWTMiddleware {
	return &jwt.GinJWTMiddleware{
		Realm:      singleton.Conf.SiteName,
		Key:        []byte(singleton.Conf.JWTSecretKey),
		CookieName: "nz-jwt",
		SendCookie: true,
		// Pin the signing algorithm so a future library default change (or an
		// `alg: none` confusion attempt) cannot weaken token validation.
		SigningAlgorithm: "HS256",
		// Lax keeps OAuth callback redirects (top-level GET navigations from
		// the provider domain) working while blocking cross-site POST CSRF.
		// HttpOnly/Secure are intentionally left default: the frontend reads
		// `!!document.cookie` for login-state display and many deployments
		// terminate TLS at a proxy upstream — both warrant a separate change.
		CookieSameSite: http.SameSiteLaxMode,
		Timeout:        time.Hour * time.Duration(singleton.Conf.JWTTimeout),
		MaxRefresh:     time.Hour * time.Duration(singleton.Conf.JWTTimeout),
		IdentityKey:    model.CtxKeyAuthorizedUser,
		PayloadFunc:    payloadFunc(),

		IdentityHandler: identityHandler(),
		Authenticator:   authenticator(),
		Authorizator:    authorizator(),
		Unauthorized:    unauthorized(),
		// query: token still accepted because the WebSocket browser API
		// cannot set Authorization headers; removing it would break the
		// /ws/* routes until the frontend migrates to cookie auth.
		TokenLookup:   "header: Authorization, query: token, cookie: nz-jwt",
		TokenHeadName: "Bearer",
		TimeFunc:      time.Now,

		LoginResponse: func(c *gin.Context, code int, token string, expire time.Time) {
			if value, ok := c.Get("completedPasswordLogin"); ok {
				event := value.(singleton.LoginNotice)
				loginNotice(c, event.UserID, event.Account, "账号密码", singleton.LoginSucceeded)
			}
			setCSRFCookie(c)
			c.JSON(http.StatusOK, model.CommonResponse[model.LoginResponse]{
				Success: true,
				Data: model.LoginResponse{
					Token:  token,
					Expire: expire.Format(time.RFC3339),
				},
			})
		},
		RefreshResponse: refreshResponse,
	}
}

func payloadFunc() func(data any) jwt.MapClaims {
	return func(data any) jwt.MapClaims {
		if v, ok := data.(map[string]interface{}); ok {
			return v
		}
		return jwt.MapClaims{}
	}
}

func identityHandler() func(c *gin.Context) any {
	return func(c *gin.Context) any {
		claims := jwt.ExtractClaims(c)

		keyID, ok := claims[jwtClaimKeyID].(string)
		if !ok || keyID == "" {
			return nil
		}
		encodedUID, ok := claims[jwtClaimUserID].(string)
		if !ok || encodedUID == "" {
			return nil
		}
		claimUID, err := idcodec.Decode(encodedUID)
		if err != nil {
			realIP := c.GetString(model.CtxKeyRealIPStr)
			model.BlockIP(singleton.DB, realIP, model.WAFBlockReasonTypeBruteForceToken, model.BlockIDToken)
			return nil
		}

		var sess model.JWTSession
		if err := singleton.DB.First(&sess, "key_id = ?", keyID).Error; err != nil {
			return nil
		}
		if sess.RevokedAt != nil {
			c.Set(endedSessionKey, true)
			return nil
		}
		now := time.Now()
		if now.After(sess.ExpiresAt) {
			c.Set(endedSessionKey, true)
			return nil
		}
		if claimUID != sess.UserID {
			realIP := c.GetString(model.CtxKeyRealIPStr)
			model.BlockIP(singleton.DB, realIP, model.WAFBlockReasonTypeBruteForceToken, model.BlockIDToken)
			return nil
		}
		currentIP := c.GetString(model.CtxKeyRealIPStr)
		if !singleton.Conf.JWTIPChangeAllowed() && sess.IP != currentIP {
			c.Set(model.CtxKeyIsIPMismatch, true)
			return nil
		}

		var user model.User
		if err := singleton.DB.First(&user, sess.UserID).Error; err != nil {
			return nil
		}
		if user.TokenVersion != sess.TokenVersion {
			return nil
		}

		_ = singleton.DB.Model(&model.JWTSession{}).
			Where("key_id = ?", keyID).
			Update("last_used_at", now).Error

		c.Set(jwtClaimKeyID, keyID)
		return &user
	}
}

// User Login
// @Summary user login
// @Schemes
// @Description user login
// @Accept json
// @param loginRequest body model.LoginRequest true "Login Request"
// @Produce json
// @Success 200 {object} model.CommonResponse[model.LoginResponse]
// @Router /login [post]
func authenticator() func(c *gin.Context) (any, error) {
	return func(c *gin.Context) (any, error) {
		var loginVals model.LoginRequest
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
		if err := c.ShouldBind(&loginVals); err != nil {
			passwordLoginFailureNotice(c, 0, loginVals.Username, loginVals.Password, singleton.LoginInvalidRequest)
			return "", jwt.ErrMissingLoginValues
		}

		var user model.User
		realip := c.GetString(model.CtxKeyRealIPStr)

		if err := singleton.DB.Select("id", "password", "reject_password", "token_version", "totp_enabled", "totp_password_disabled", "totp_secret", "totp_last_step", "totp_recovery").Where("username = ?", loginVals.Username).First(&user).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				model.BlockIP(singleton.DB, realip, model.WAFBlockReasonTypeLoginFail, model.BlockIDUnknownUser)
				passwordLoginFailureNotice(c, 0, loginVals.Username, loginVals.Password, singleton.LoginUnknownAccount)
			} else {
				passwordLoginFailureNotice(c, 0, loginVals.Username, loginVals.Password, singleton.LoginInternalError)
			}
			return nil, jwt.ErrFailedAuthentication
		}

		if user.RejectPassword {
			passwordLoginFailureNotice(c, user.ID, loginVals.Username, loginVals.Password, singleton.LoginPasswordDisabled)
			model.BlockIP(singleton.DB, realip, model.WAFBlockReasonTypeLoginFail, int64(user.ID))
			return nil, jwt.ErrFailedAuthentication
		}

		if err := bcrypt.CompareHashAndPassword([]byte(user.Password), []byte(loginVals.Password)); err != nil {
			passwordLoginFailureNotice(c, user.ID, loginVals.Username, loginVals.Password, singleton.LoginBadPassword)
			model.BlockIP(singleton.DB, realip, model.WAFBlockReasonTypeLoginFail, int64(user.ID))
			return nil, jwt.ErrFailedAuthentication
		}

		// Password proof is required before revealing whether a second factor is enabled.
		if user.TOTPEnabled && !user.TOTPPasswordDisabled {
			c.Header("Cache-Control", "no-store")
			if strings.TrimSpace(loginVals.Code) == "" {
				c.Set("passwordLoginTOTPError", "ApiErrorTOTPRequired")
				return nil, jwt.ErrFailedAuthentication
			}
			if err := singleton.VerifyUserTOTP(singleton.DB, &user, loginVals.Code, time.Now()); err != nil {
				kind := "ApiErrorTOTPInvalid"
				if errors.Is(err, singleton.ErrTOTPLimited) {
					kind = "ApiErrorTOTPLimited"
				}
				reason := singleton.LoginBadFactor
				if errors.Is(err, singleton.ErrTOTPLimited) {
					reason = singleton.LoginFactorLimited
				}
				passwordLoginFailureNotice(c, user.ID, loginVals.Username, loginVals.Password, reason)
				c.Set("passwordLoginTOTPError", kind)
				model.BlockIP(singleton.DB, realip, model.WAFBlockReasonTypeLoginFail, int64(user.ID))
				return nil, jwt.ErrFailedAuthentication
			}
		}
		model.UnblockIP(singleton.DB, realip, model.BlockIDUnknownUser)
		model.UnblockIP(singleton.DB, realip, int64(user.ID))

		claims, err := issueJWTSession(c, &user, singleton.Conf.JWTTimeout)
		if err != nil {
			passwordLoginFailureNotice(c, user.ID, loginVals.Username, loginVals.Password, singleton.LoginInternalError)
			return nil, err
		}
		c.Set("completedPasswordLogin", singleton.LoginNotice{UserID: user.ID, Account: loginVals.Username})
		return claims, nil
	}
}

func authorizator() func(data any, c *gin.Context) bool {
	return func(data any, c *gin.Context) bool {
		_, ok := data.(*model.User)
		return ok
	}
}

func unauthorized() func(c *gin.Context, code int, message string) {
	return func(c *gin.Context, code int, message string) {
		message = "ApiErrorUnauthorized"
		if factorError := c.GetString("passwordLoginTOTPError"); factorError != "" {
			message = factorError
		}
		c.JSON(http.StatusOK, model.CommonResponse[any]{
			Success: false,
			Error:   message,
		})
	}
}

// Refresh token
// @Summary Refresh token
// @Security BearerAuth
// @Schemes
// @Description Refresh token
// @Tags auth required
// @Produce json
// @Success 200 {object} model.CommonResponse[model.LoginResponse]
// @Router /refresh-token [post]
func refreshResponse(c *gin.Context, code int, token string, expire time.Time) {
	if keyID := c.GetString(jwtClaimKeyID); keyID != "" {
		_ = singleton.DB.Model(&model.JWTSession{}).
			Where("key_id = ?", keyID).
			Updates(map[string]interface{}{
				"expires_at":   backendSessionDeadline(c, expire, true),
				"last_used_at": time.Now(),
			}).Error
	}
	setCSRFCookie(c)
	c.JSON(http.StatusOK, model.CommonResponse[model.LoginResponse]{
		Success: true,
		Data: model.LoginResponse{
			Token:  token,
			Expire: expire.Format(time.RFC3339),
		},
	})
}

// Logout
// @Summary Logout
// @Security BearerAuth
// @Schemes
// @Description Revoke the current login session and expire its cookie
// @Tags auth required
// @Produce json
// @Success 200 {object} model.CommonResponse[any]
// @Router /logout [post]
//
// The frontend used to "log out" by deleting its cookies only. That ends
// nothing on the server: a token copied out of the browser (or sent in an
// Authorization header) stayed valid until expiry. Revoke the session row so
// identityHandler rejects it from now on. Only this session is revoked; the
// user's other devices stay signed in.
func logout(c *gin.Context) (any, error) {
	keyID, _ := jwt.ExtractClaims(c)[jwtClaimKeyID].(string)
	if keyID != "" {
		if err := singleton.RevokeJWTSession(keyID); err != nil {
			return nil, newGormError("%v", err)
		}
	}
	backendSessionDeadline(c, time.Time{}, false)
	// Mirror the attributes gin-jwt used when it set the cookie (host-only,
	// Path=/, SameSite=Lax), otherwise the browser keeps the original.
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie("nz-jwt", "", -1, "/", "", false, false)
	return nil, nil
}

func fallbackAuthMiddleware(mw *jwt.GinJWTMiddleware) func(c *gin.Context) {
	return func(c *gin.Context) {
		claims, err := mw.GetClaimsFromJWT(c)
		if err != nil {
			return
		}

		switch v := claims["exp"].(type) {
		case nil:
			return
		case float64:
			if int64(v) < mw.TimeFunc().Unix() {
				return
			}
		case json.Number:
			n, err := v.Int64()
			if err != nil {
				return
			}
			if n < mw.TimeFunc().Unix() {
				return
			}
		default:
			return
		}

		realIP := c.GetString(model.CtxKeyRealIPStr)

		c.Set("JWT_PAYLOAD", claims)
		identity := mw.IdentityHandler(c)

		if identity != nil {
			// An expired access password downgrades optional browser routes
			// (including a reconnecting live stream) to their guest projection.
			if browserSessionRequest(c) {
				cfg := currentBackendAccessConfig()
				if backendPasswordRequiredAt(cfg, time.Now()) && !validBackendCookie(c, cfg) {
					if !endDeniedBrowserSession(c, cfg, "/dashboard/") {
						return
					}
					c.Set(jwtClaimKeyID, "")
					c.Next()
					return
				}
			}
			model.UnblockIP(singleton.DB, realIP, model.BlockIDToken)
			c.Set(mw.IdentityKey, identity)
		} else {
			isIpMismatch := c.GetBool(model.CtxKeyIsIPMismatch)
			if !isIpMismatch && !c.GetBool(endedSessionKey) {
				waf.ShowBlockPage(c, model.BlockIP(singleton.DB, realIP, model.WAFBlockReasonTypeBruteForceToken, model.BlockIDToken))
				return
			}
		}

		c.Next()
	}
}
