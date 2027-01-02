// AUTO-GENERATED from @yesson/contracts buildOpenApiDocument() — DO NOT EDIT DIRECTLY.
// Regenerate with: pnpm --filter @yesson/sdk generate
export interface paths {
    "/.well-known/oauth-authorization-server": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** RFC 8414 OAuth 2.1 Authorization Server Metadata (PKCE S256 & read-only default scopes) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OAuth 2.1 Authorization Server Metadata document */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["OAuthAuthorizationServerMetadata"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/bootstrap": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** One-time First-Admin Bootstrap creating the initial instance owner and workspace */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["InstanceBootstrapRequest"];
                };
            };
            responses: {
                /** @description Initial owner, session, and workspace created */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["InstanceBootstrapResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/bootstrap/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Check whether the instance requires one-time First-Admin Bootstrap */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Current instance bootstrap status */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["BootstrapStatusResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/passkeys": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List WebAuthn/Passkey credentials registered for the current user */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Registered passkeys */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyListResponse"];
                    };
                };
                /** @description Authentication required */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/passkeys/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete a Passkey credential owned by the current user */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Passkey deleted */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeletePasskeyResponse"];
                    };
                };
                /** @description Passkey not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/passkeys/authenticate/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Generate WebAuthn/Passkey assertion options and challenge */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description WebAuthn authentication options */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyChallengeOptionsResponse"];
                    };
                };
                /** @description No passkeys registered */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/passkeys/authenticate/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Verify WebAuthn/Passkey assertion and mark current session MFA-verified */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PasskeyAuthVerifyRequest"];
                };
            };
            responses: {
                /** @description Passkey verified and session marked MFA-verified */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyAuthVerifyResponse"];
                    };
                };
                /** @description Invalid assertion */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/passkeys/register/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Generate WebAuthn/Passkey registration options and challenge */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description WebAuthn registration options */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyChallengeOptionsResponse"];
                    };
                };
                /** @description Authentication required */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/passkeys/register/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Verify WebAuthn registration attestation and save Passkey credential */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PasskeyRegisterVerifyRequest"];
                };
            };
            responses: {
                /** @description Passkey registered */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeySummary"];
                    };
                };
                /** @description Invalid challenge or attestation response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/recovery-codes/regenerate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Regenerate 10 single-use recovery codes after verifying a TOTP code */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TotpCodeRequest"];
                };
            };
            responses: {
                /** @description Freshly generated single-use recovery codes (shown once) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RecoveryCodesResponse"];
                    };
                };
                /** @description Invalid verification code */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/recovery-codes/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Consume a single-use recovery code to satisfy MFA step-up */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RecoveryCodeVerifyRequest"];
                };
            };
            responses: {
                /** @description Recovery code accepted and session marked MFA-verified */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RecoveryCodeVerifyResponse"];
                    };
                };
                /** @description Invalid or already-used recovery code */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get MFA enrollment and current-session MFA verification status */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Current MFA status */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MfaStatusResponse"];
                    };
                };
                /** @description Authentication required */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/totp/disable": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Disable TOTP authenticator after verifying a TOTP or recovery code */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TotpCodeRequest"];
                };
            };
            responses: {
                /** @description TOTP disabled and recovery codes cleared */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TotpDisableResponse"];
                    };
                };
                /** @description Invalid verification code */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/totp/enroll": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Start RFC 6238 TOTP enrollment and receive otpauth URI */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Pending TOTP enrollment secret and otpauth URI */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TotpEnrollResponse"];
                    };
                };
                /** @description Authentication required */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description TOTP already enabled */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/totp/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Verify a 6-digit RFC 6238 TOTP code (activates pending factor or completes step-up) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TotpCodeRequest"];
                };
            };
            responses: {
                /** @description TOTP verified (includes 10 recovery codes on initial activation) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TotpVerifyResponse"];
                    };
                };
                /** @description Invalid or replayed TOTP code */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get current authenticated session */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Active session or null */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AuthSessionResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List active sessions owned by the authenticated user */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Active sessions list (omitting raw tokens) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ListSessionsResponse"];
                    };
                };
                /** @description Authentication required */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/sessions/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Revoke a single active session owned by the authenticated user */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Session revoked */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RevokeSessionResponse"];
                    };
                };
                /** @description Authentication required */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Session not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/sessions/revoke-all": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Revoke all sessions owned by the authenticated user (optionally keeping current) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RevokeAllSessionsRequest"];
                };
            };
            responses: {
                /** @description Sessions revoked */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RevokeAllSessionsResponse"];
                    };
                };
                /** @description Authentication required */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/sign-in/email": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sign in with email and password (sets session cookie) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SignInEmailRequest"];
                };
            };
            responses: {
                /** @description Authenticated user and session */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AuthSessionResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/sign-up/email": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sign up a new account with email and password (Better Auth) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SignUpEmailRequest"];
                };
            };
            responses: {
                /** @description Created user and session */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AuthSessionResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/sso/{providerId}/initiate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Initiate SAML 2.0 or OIDC SSO authentication flow */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SsoInitiateRequest"];
                };
            };
            responses: {
                /** @description SSO initiation redirect URL and state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SsoInitiateResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/sso/discover": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Discover enabled SSO providers for an email domain or workspace */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SsoDiscoverRequest"];
                };
            };
            responses: {
                /** @description SSO discovery response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SsoDiscoverResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/sso/oidc/{providerId}/callback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** OIDC authorization code callback */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Authenticated session established */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/sso/saml/{providerId}/acs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SAML 2.0 Assertion Consumer Service (ACS) callback */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Authenticated session established */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/sso/saml/{providerId}/metadata": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Download SAML 2.0 Service Provider (SP) metadata XML */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description SAML SP metadata XML */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/automations/process": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Process pending event_outbox automation triggers deterministically */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ProcessAutomationsRequest"];
                };
            };
            responses: {
                /** @description Automation processing summary */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProcessAutomationsResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/buttons/execute": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Execute server-side actions for an editor /button block */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ExecuteButtonBlockRequest"];
                };
            };
            responses: {
                /** @description Button block execution result */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ButtonExecutionResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/comments/{threadId}/replies": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Add a reply to a comment thread */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateCommentReplyRequest"];
                };
            };
            responses: {
                /** @description Created comment reply */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CommentMessage"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/comments/{threadId}/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Resolve or reopen a comment thread */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ResolveCommentThreadRequest"];
                };
            };
            responses: {
                /** @description Updated comment thread */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CommentThread"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/comments/messages/{messageId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Edit a comment message */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateCommentMessageRequest"];
                };
            };
            responses: {
                /** @description Updated comment message */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CommentMessage"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/comments/messages/{messageId}/reactions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Toggle an emoji reaction on a comment message */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ToggleCommentReactionRequest"];
                };
            };
            responses: {
                /** @description Updated message reactions */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ToggleCommentReactionResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List databases in a workspace */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Workspace database collections */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CollectionListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create a full-page or inline database collection */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateCollectionRequest"];
                };
            };
            responses: {
                /** @description Created collection with default Title property and View */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CollectionDetail"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get database collection with properties, views, and templates */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Collection detail */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CollectionDetail"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Update database collection metadata or lock state */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateCollectionRequest"];
                };
            };
            responses: {
                /** @description Updated collection */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Collection"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/databases/{id}/automations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List all automation rules for a database (unlimited per R1) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Database automation rules */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AutomationRuleListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create a database automation rule */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateAutomationRuleRequest"];
                };
            };
            responses: {
                /** @description Created automation rule */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AutomationRule"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/automations/{ruleId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete a database automation rule */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deleted automation rule */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeleteDatabaseResourceResponse"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Update or toggle a database automation rule */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateAutomationRuleRequest"];
                };
            };
            responses: {
                /** @description Updated automation rule */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AutomationRule"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/databases/{id}/automations/runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List automation execution run logs for a database */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Automation run logs */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AutomationRunLogListResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/chart": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Compute server-side Chart View aggregations (X/Y grouping, stacked series, date bucketing, sorting) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ChartAggregateRequest"];
                };
            };
            responses: {
                /** @description Aggregated chart buckets and series */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ChartAggregateResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/dependencies": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 1-click enable or disable Dependencies (paired Blocking/Blocked by self-relation & shift mode) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["EnableDependenciesRequest"];
                };
            };
            responses: {
                /** @description Updated collection detail with dependencies_config */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CollectionDetail"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        /** Update Dependencies shift mode or date property */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateDependenciesConfigRequest"];
                };
            };
            responses: {
                /** @description Updated collection detail */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CollectionDetail"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/databases/{id}/page-layout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Save customizable row Page Layout (up to 4 pinned properties, sections/tabs, side panel modules) */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdatePageLayoutRequest"];
                };
            };
            responses: {
                /** @description Updated collection with persisted page_layout */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Collection"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/properties": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Add a property definition to a database collection */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AddPropertyRequest"];
                };
            };
            responses: {
                /** @description Created property definition */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PropertyDef"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/properties/{propertyId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete a non-primary property from a collection */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deleted property */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeleteDatabaseResourceResponse"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Rename, reorder, or update config of a property without rewriting rows */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdatePropertyRequest"];
                };
            };
            responses: {
                /** @description Updated property definition */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PropertyDef"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/databases/{id}/properties/{propertyId}/change-type": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Change property type and safely migrate existing row values */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ChangePropertyTypeRequest"];
                };
            };
            responses: {
                /** @description Converted property definition and migrated row count */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ChangePropertyTypeResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/query": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Execute dynamic indexed database query (filters, sorts, groups, cursor pagination, rollups, aggregations) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["DatabaseQueryRequest"];
                };
            };
            responses: {
                /** @description Queried database rows, groups, cursor, and column summary calculations */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DatabaseQueryResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/rows": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List rows in a database collection */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Database rows */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DatabaseRowListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create a database row (real block with Yjs doc body and atomic unique_id) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateDatabaseRowRequest"];
                };
            };
            responses: {
                /** @description Created database row */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DatabaseRow"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/rows/{rowId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Soft-delete (trash) a database row */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deleted row */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeleteDatabaseResourceResponse"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Update a database row title, metadata, or property values */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateDatabaseRowRequest"];
                };
            };
            responses: {
                /** @description Updated database row */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DatabaseRow"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/databases/{id}/rows/{rowId}/buttons/{propertyId}/run": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Execute a Database Button property on a specific row */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ExecuteButtonPropertyRequest"];
                };
            };
            responses: {
                /** @description Button execution result */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ButtonExecutionResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/sub-items": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 1-click enable or disable Sub-Items (paired Parent/Sub-item self-relation) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["EnableSubItemsRequest"];
                };
            };
            responses: {
                /** @description Updated collection detail with sub_items_config */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CollectionDetail"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/tasks-config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Mark a database as a Tasks database wired into Home My Tasks */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateTasksConfigRequest"];
                };
            };
            responses: {
                /** @description Updated collection with tasks_config enabled */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Collection"];
                    };
                };
            };
        };
        post?: never;
        /** Unmark a database as a Tasks database */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Updated collection with tasks_config cleared */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Collection"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/templates/{templateId}/recurrence": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Configure or disable recurring schedule on a Database Template (pg-boss cron) */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateTemplateRecurrenceRequest"];
                };
            };
            responses: {
                /** @description Updated database template with recurrence schedule */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CollectionTemplate"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/views": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a collection view */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateCollectionViewRequest"];
                };
            };
            responses: {
                /** @description Created view */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CollectionView"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/databases/{id}/views/{viewId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete a collection view (cannot delete the last remaining view) */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deleted view */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeleteDatabaseResourceResponse"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Update a collection view */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateCollectionViewRequest"];
                };
            };
            responses: {
                /** @description Updated view */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CollectionView"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/export/jobs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List bulk export jobs for a workspace */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Bulk export jobs list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["BulkExportJobListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create an async bulk workspace or subtree export job (Markdown/CSV, HTML, or Bulk PDF ZIP) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateBulkExportRequest"];
                };
            };
            responses: {
                /** @description Completed bulk export job (wait=true) */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["BulkExportJob"];
                    };
                };
                /** @description Queued bulk export job */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["BulkExportJob"];
                    };
                };
                /** @description PDF export unavailable (headless Chromium missing or host memory < 1024 MiB); Markdown, HTML, and CSV exports remain available */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/export/jobs/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get status and metadata for a bulk export job */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Bulk export job details */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["BulkExportJob"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/export/jobs/{id}/download": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Download the completed ZIP archive for a bulk export job from BlobStore */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description ZIP archive stream */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/export/mirror": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Trigger an atomic Obsidian-compatible workspace export mirror (ADR-0004) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ExportMirrorRequest"];
                };
            };
            responses: {
                /** @description Export mirror completed atomically */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ExportMirrorResult"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/forms/{slug}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Fetch sanitized Form View metadata by view ID or share slug (public or internal ACL) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Sanitized form metadata */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PublicFormMetaResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/forms/{slug}/submit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Submit a Form View response to create a validated database row (rate-limited for public forms) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["FormSubmitRequest"];
                };
            };
            responses: {
                /** @description Form response created as a new database row */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["FormSubmitResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/graph": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Query permission-filtered Global or Local Knowledge Graph (nodes & typed edges) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Permission-filtered graph nodes and edges */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GraphResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/home/my-tasks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Roll up tasks assigned to the active user across all marked Tasks databases */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Rolled-up My Tasks list and connected Tasks databases */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MyTasksResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/import/html": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Import a standalone HTML file into a Yesson page */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StartHtmlImportRequest"];
                };
            };
            responses: {
                /** @description HTML import completed */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ImportJob"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/import/jobs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List import jobs in a workspace */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Workspace import jobs */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ImportJobListResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/import/jobs/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get import job status, progress stats, and Parity Report */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Import job record */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ImportJob"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/import/jobs/{id}/report": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Download Parity Report as JSON or Markdown */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Parity Report JSON */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ParityReport"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/import/jobs/{id}/resume": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Resume an interrupted or failed Notion API import job */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ResumeNotionApiImportRequest"];
                };
            };
            responses: {
                /** @description Resumed import job state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ImportJob"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/import/markdown": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Import an Obsidian/Markdown vault (folder, ZIP, or file batch) into Yesson */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StartMarkdownVaultImportRequest"];
                };
            };
            responses: {
                /** @description Markdown vault import completed */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ImportJob"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/import/notion/api": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Start or resume a resumable Notion API import job */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StartNotionApiImportRequest"];
                };
            };
            responses: {
                /** @description Import job started or completed */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ImportJob"];
                    };
                };
                /** @description Import job accepted for background execution */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ImportJob"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/import/notion/zip": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Import a Notion Markdown & CSV ZIP export (offline fallback) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StartNotionZipImportRequest"];
                };
            };
            responses: {
                /** @description ZIP import job completed or started */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ImportJob"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/integrations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List workspace integrations (internal tokens & public OAuth 2.1 apps) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Workspace integrations list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["IntegrationListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create a workspace integration (internal or public OAuth 2.1 app) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateIntegrationRequest"];
                };
            };
            responses: {
                /** @description Created integration with one-time secret */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreateIntegrationResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/integrations/{appId}/webhooks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List outbound webhook subscriptions for an integration */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Webhook subscriptions */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WebhookSubscriptionListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create a signed outbound webhook subscription (returns signing secret once) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateWebhookSubscriptionRequest"];
                };
            };
            responses: {
                /** @description Created webhook subscription and one-time signing secret */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreateWebhookSubscriptionResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/integrations/{appId}/webhooks/{webhookId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete an outbound webhook subscription */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deleted confirmation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        options?: never;
        head?: never;
        /** Update an outbound webhook subscription */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateWebhookSubscriptionRequest"];
                };
            };
            responses: {
                /** @description Updated webhook subscription */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WebhookSubscription"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/integrations/{appId}/webhooks/{webhookId}/deliveries": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List delivery logs for an outbound webhook subscription */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Webhook deliveries */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WebhookDeliveryListResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/integrations/{appId}/webhooks/{webhookId}/deliveries/{deliveryId}/redeliver": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Re-queue a webhook delivery for immediate redelivery */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Updated delivery record */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WebhookDelivery"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/integrations/{appId}/webhooks/{webhookId}/rotate-secret": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Rotate the HMAC-SHA256 signing secret of a webhook subscription */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description New signing secret (returned once) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RotateWebhookSecretResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/integrations/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Update integration metadata, scopes/capabilities, or OAuth redirect URIs */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateIntegrationRequest"];
                };
            };
            responses: {
                /** @description Updated integration */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["IntegrationApp"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/integrations/{id}/rotate-secret": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Rotate internal integration token or OAuth client secret */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Rotated one-time secret */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RotateIntegrationSecretResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/notifications/preferences": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the signed-in user's notification preferences for a workspace */
        get: {
            parameters: {
                query: {
                    workspace_id: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Saved preferences, or the defaults when none are saved */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationPreferences"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Change the signed-in user's notification preferences for a workspace */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateNotificationPreferencesRequest"];
                };
            };
            responses: {
                /** @description Updated preferences */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationPreferences"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/pages/{id}/analytics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Page Analytics (views, unique viewers, and edit trend) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Page analytics summary */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PageAnalyticsResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{id}/backlinks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List permission-filtered incoming backlinks for a page with live titles and snippets */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Incoming backlinks for the target page */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["BacklinksResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{id}/connections": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List integrations explicitly connected to a page or database */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Page connections list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PageConnectionsListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Connect an integration bot user to a page or database via permission_rule */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ConnectPageIntegrationRequest"];
                };
            };
            responses: {
                /** @description Connected integration summary */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PageConnectionsListResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{id}/export/pdf": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Render and download a print-fidelity single-page PDF via headless Chromium */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SinglePagePdfExportRequest"];
                };
            };
            responses: {
                /** @description PDF document bytes */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description PDF export unavailable (headless Chromium missing or host memory < 1024 MiB); Markdown, HTML, and CSV exports remain available */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{id}/publish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Publish to Web configuration and effective workspace policy for a page */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Publish state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PublishedPage"];
                    };
                };
            };
        };
        /** Publish or update a page on the public web (/public/{slug}) */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PublishPageRequest"];
                };
            };
            responses: {
                /** @description Published page settings */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PublishedPage"];
                    };
                };
            };
        };
        post?: never;
        /** Unpublish a page from the public web */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Unpublished page state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PublishedPage"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{id}/share": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Share Menu snapshot (people, groups, guests, general access, inherited badges) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Permission-filtered share snapshot */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ShareSnapshot"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{id}/share/general-access": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Set General Access (Private / Anyone in workspace / Anyone with link) */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateGeneralAccessRequest"];
                };
            };
            responses: {
                /** @description Updated share snapshot */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ShareSnapshot"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{id}/share/invite": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Invite a member, group, or external guest by email with a permission level */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ShareInviteRequest"];
                };
            };
            responses: {
                /** @description Invite result with updated share snapshot */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ShareInviteResult"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{id}/verification": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Wiki Verification metadata for a page or database */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Page verification state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PageVerificationResponse"];
                    };
                };
            };
        };
        /** Verify or re-verify a page or database with an owner and optional expiry */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["VerifyPageRequest"];
                };
            };
            responses: {
                /** @description Saved page verification */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PageVerification"];
                    };
                };
            };
        };
        post?: never;
        /** Remove Wiki Verification from a page or database */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Removed confirmation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{id}/views": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Record a privacy-respecting page view into daily aggregated counts */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RecordPageViewRequest"];
                };
            };
            responses: {
                /** @description Updated daily view counters */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RecordPageViewResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{pageId}/comments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List comment threads for a page */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Comment threads with messages and grouped reactions */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ListCommentThreadsResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create a page, block, inline, or property-anchored comment thread */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateCommentThreadRequest"];
                };
            };
            responses: {
                /** @description Created comment thread */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CommentThread"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{pageId}/follow": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Follow or unfollow a page for updates notifications */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TogglePageFollowRequest"];
                };
            };
            responses: {
                /** @description Updated page follow status */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PageFollowStatus"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{pageId}/suggestions/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Record a suggested edit creation, acceptance, or rejection event */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RecordSuggestionEventRequest"];
                };
            };
            responses: {
                /** @description Recorded suggestion activity item */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PageActivityItem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/pages/{pageId}/updates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get chronological updates feed and follow status for a page */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Page updates feed */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PageUpdatesResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/permissions/effective": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Evaluate effective inherited permission level for an actor on a block */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Effective permission level and capabilities */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EffectivePermissionResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/permissions/rules": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Upsert a permission rule on a block */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpsertPermissionRuleRequest"];
                };
            };
            responses: {
                /** @description Upserted permission rule */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PermissionRule"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/public/{slug}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Fetch published web page content, breadcrumbs, children, and robots metadata */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Public page payload */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PublicPageViewResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/public/{slug}/comments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Post a comment on a published page when allow_comments is enabled */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PublicCommentRequest"];
                };
            };
            responses: {
                /** @description Created comment thread */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            [key: string]: unknown;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/public/{slug}/content": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Edit a published page when allow_editing is enabled (logged-in users only) */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["EditPublicPageContentRequest"];
                };
            };
            responses: {
                /** @description Updated public page */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PublicPageViewResponse"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/public/{slug}/duplicate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Duplicate a published page (and published sub-pages) as a template into a target workspace */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["DuplicatePublicPageRequest"];
                };
            };
            responses: {
                /** @description Duplicated page result */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DuplicatePublicPageResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/public/{slug}/search": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Search pages strictly inside a published page subtree */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Public subtree search results */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PublicSubtreeSearchResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/security/instance-config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Inspect host/instance security preset, env/config locks, and live exposure warnings */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Instance security configuration snapshot */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["InstanceSecurityConfigSnapshot"];
                    };
                };
            };
        };
        /** Update host/instance security preset or overrides (forbids switching to local_only from remote sessions) */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateInstanceSecurityConfigRequest"];
                };
            };
            responses: {
                /** @description Updated instance security configuration snapshot */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["InstanceSecurityConfigSnapshot"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teamspaces": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List workspace teamspaces (active or including archived) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Teamspaces list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TeamspaceListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create a new teamspace (open, closed, or private) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateTeamspaceRequest"];
                };
            };
            responses: {
                /** @description Created teamspace */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Teamspace"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teamspaces/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Rename or update teamspace icon, description, or visibility */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateTeamspaceRequest"];
                };
            };
            responses: {
                /** @description Updated teamspace */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Teamspace"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/teamspaces/{id}/archive": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Archive a teamspace */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TeamspaceMutationWorkspaceBody"];
                };
            };
            responses: {
                /** @description Archived teamspace */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Teamspace"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teamspaces/{id}/join": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Self-join an Open teamspace */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Teamspace membership record */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TeamspaceMemberDetail"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teamspaces/{id}/leave": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Leave a teamspace (blocked if last owner) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Leave confirmation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teamspaces/{id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Restore an archived teamspace */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TeamspaceMutationWorkspaceBody"];
                };
            };
            responses: {
                /** @description Restored teamspace */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Teamspace"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teamspaces/{teamspaceId}/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List teamspace members */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Teamspace members */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TeamspaceMemberDetailListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Add a workspace member to a teamspace (owner or administrator) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AddTeamspaceMemberRequest"];
                };
            };
            responses: {
                /** @description Added teamspace member */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TeamspaceMemberDetail"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teamspaces/{teamspaceId}/members/{userId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Remove a teamspace member (blocked for the last owner) */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Removal confirmation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        options?: never;
        head?: never;
        /** Update a teamspace member role (owner/member) */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateTeamspaceMemberRoleRequest"];
                };
            };
            responses: {
                /** @description Updated teamspace member */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TeamspaceMemberDetail"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/templates/system": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List built-in free starter system templates (zero paid marketplace, zero AI) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Built-in starter system templates catalog */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SystemTemplateCatalogResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/templates/system/install": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Instantly install a built-in free starter template into a workspace */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["InstallSystemTemplateRequest"];
                };
            };
            responses: {
                /** @description Installed template summary with created page and collection IDs */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["InstallSystemTemplateResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/users/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Update the signed-in user's display name and avatar */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateCurrentUserProfileRequest"];
                };
            };
            responses: {
                /** @description Updated user record */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description Invalid display name or avatar URL */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Authentication required */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/webhooks/process": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Process pending outbox events and due outbound webhook deliveries */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ProcessWebhooksRequest"];
                };
            };
            responses: {
                /** @description Processing summary */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProcessWebhooksResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/analytics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Workspace Content Analytics dashboard summary */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Workspace content analytics */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WorkspaceAnalyticsResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/audit-log": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Query immutable append-only workspace Audit Log with filters */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Filtered audit log page */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AuditLogListResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/audit-log/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Export filtered workspace Audit Log as CSV or JSON */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description CSV or JSON audit log export */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/audit-log/process": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Drain pending event_outbox records into immutable audit_event rows */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Audit worker processing summary */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AuditLogProcessResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/audit/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Verify SHA-256 hash-chain integrity across workspace audit_event records */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Hash-chain integrity verification result */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AuditChainVerificationResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/emojis": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List custom workspace emoji */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Custom emoji, newest first */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WorkspaceCustomEmojiListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Add a custom emoji from an image the caller uploaded */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateWorkspaceCustomEmojiRequest"];
                };
            };
            responses: {
                /** @description Created custom emoji */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WorkspaceCustomEmoji"];
                    };
                };
                /** @description The name is already taken in this workspace */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/emojis/{emojiId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete a custom emoji (its creator or a workspace administrator) */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    emojiId: string;
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deletion confirmation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/published-pages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List all published web pages in a workspace */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Published pages list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PublishedPageListResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/rag/backfill": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List workspace RAG embedding backfill jobs */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Workspace RAG backfill jobs */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RagBackfillJobListResponse"];
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace admin permission required */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        /** Start a crash-resumable, rate-throttled RAG embedding backfill job */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StartRagBackfillRequest"];
                };
            };
            responses: {
                /** @description Created RAG backfill job */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RagBackfillJob"];
                    };
                };
                /** @description Validation error or embeddings disabled */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace admin permission required */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/rag/backfill/{jobId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Pause, resume, or cancel a workspace RAG backfill job */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    jobId: string;
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ControlRagBackfillRequest"];
                };
            };
            responses: {
                /** @description Updated RAG backfill job state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RagBackfillJob"];
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace admin permission required */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Backfill job not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/rag/chunks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List and filter indexed workspace RAG chunks for admin inspection */
        get: {
            parameters: {
                query?: {
                    limit?: number;
                    offset?: number | null;
                    page_id?: string;
                    q?: string;
                };
                header?: never;
                path: {
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated workspace RAG chunks */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RagChunkListResponse"];
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace admin permission required */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/rag/chunks/{chunkId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete an indexed RAG chunk from PostgreSQL and any configured external vector store */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    chunkId: string;
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deleted RAG chunk confirmation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {boolean} */
                            deleted: true;
                            id: string;
                        };
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace admin permission required */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Chunk not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Manually edit an indexed RAG chunk, recalculate SHA-256 content hash, and optionally re-embed */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    chunkId: string;
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RagChunkUpdateRequest"];
                };
            };
            responses: {
                /** @description Updated RAG chunk item */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RagChunkItem"];
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace admin permission required */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Chunk not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/rag/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get workspace RAG provider configuration (redacted; default-OFF) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Workspace RAG provider configuration */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RagProviderConfig"];
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace admin permission required */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        /** Update workspace RAG provider configuration with AES-256-GCM keyring-encrypted API keys and egress consent guardrails */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateRagProviderConfigRequest"];
                };
            };
            responses: {
                /** @description Updated workspace RAG provider configuration (redacted) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RagProviderConfig"];
                    };
                };
                /** @description Validation or egress guardrail error */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace admin permission required */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/rag/retrieve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Execute mandatory-ACL hybrid RRF retrieval returning cited chunks (graceful lexical-only degradation when embeddings are disabled) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RagRetrieveRequest"];
                };
            };
            responses: {
                /** @description ACL-filtered cited chunks with untrusted-data provenance envelope */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RagRetrieveResponse"];
                    };
                };
                /** @description Validation error */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/retention": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get workspace Trash auto-purge / data retention policy (defaults to unlimited) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Workspace retention policy */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WorkspaceRetentionPolicy"];
                    };
                };
            };
        };
        /** Update workspace Trash auto-purge / data retention policy */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateWorkspaceRetentionPolicyRequest"];
                };
            };
            responses: {
                /** @description Updated workspace retention policy */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WorkspaceRetentionPolicy"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/retention/purge-now": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Run configured Trash retention auto-purge job for a workspace */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Trash purge summary */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RunTrashRetentionPurgeResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/scim/tokens": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List workspace SCIM 2.0 provisioning tokens */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description SCIM tokens list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ScimTokenListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create a workspace-scoped SCIM 2.0 Bearer token (returned once) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateScimTokenRequest"];
                };
            };
            responses: {
                /** @description Created SCIM token */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreateScimTokenResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/scim/tokens/{tokenId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Revoke a SCIM 2.0 Bearer token */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Revoked token confirmation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/security/bootstrap-admin": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** One-time First-Admin Bootstrap assigning the authenticated caller as workspace_owner on an unowned 0-member workspace */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["WorkspaceBootstrapAdminRequest"];
                };
            };
            responses: {
                /** @description Workspace first admin bootstrapped */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WorkspaceBootstrapAdminResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/security/effective-policy": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Resolve effective security toggles for a workspace (and optional teamspace) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Effective resolved security policy */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EffectiveSecurityPolicy"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/security/policy": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get workspace security policy, domain controls, and SSO enforcement settings */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Workspace security policy */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WorkspaceSecurityPolicy"];
                    };
                };
            };
        };
        /** Update workspace security policy, domain controls, and SSO enforcement settings */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateWorkspaceSecurityPolicyRequest"];
                };
            };
            responses: {
                /** @description Updated workspace security policy */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WorkspaceSecurityPolicy"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/security/profile": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Resolve the complete 5-tier tightening-only security profile matrix with per-control provenance and live exposure warnings */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Resolved 5-tier security profile */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ResolvedSecurityProfile"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/security/profile/reset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Reset workspace custom security overrides back to the active preset baseline */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Workspace security policy reset to preset baseline */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WorkspaceSecurityPolicy"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/sso/providers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List SAML 2.0 and OIDC SSO providers for a workspace */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description SSO providers list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SsoProviderListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create a SAML 2.0 or generic OIDC SSO provider */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateSsoProviderRequest"];
                };
            };
            responses: {
                /** @description Created SSO provider */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SsoProvider"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/sso/providers/{providerId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete an SSO provider */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deleted confirmation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        options?: never;
        head?: never;
        /** Update a SAML 2.0 or OIDC SSO provider */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateSsoProviderRequest"];
                };
            };
            responses: {
                /** @description Updated SSO provider */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SsoProvider"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/sso/saml/parse-metadata": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Parse and validate SAML 2.0 IdP metadata XML and X.509 certificate */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ParseSamlMetadataRequest"];
                };
            };
            responses: {
                /** @description Parsed SAML IdP metadata */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ParseSamlMetadataResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/translation/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get workspace translation settings (API key masked; off by default) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Workspace translation settings */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WorkspaceTranslationConfig"];
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace membership required */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        /** Update workspace translation settings */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateWorkspaceTranslationConfigRequest"];
                };
            };
            responses: {
                /** @description Updated workspace translation settings */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["WorkspaceTranslationConfig"];
                    };
                };
                /** @description Validation error or endpoint blocked by network policy */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace admin permission required */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/translation/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Test a translation provider with a fixed sample sentence */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TestTranslationConnectionRequest"];
                };
            };
            responses: {
                /** @description Result of the connection test */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TestTranslationConnectionResponse"];
                    };
                };
                /** @description Validation error or endpoint blocked by network policy */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace admin permission required */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/translation/translate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Translate text taken from a page the caller can read */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: string;
                };
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TranslateContentRequest"];
                };
            };
            responses: {
                /** @description Translations in request order */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TranslateContentResponse"];
                    };
                };
                /** @description Validation error or endpoint blocked by network policy */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Unauthorized */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Translation is off or workspace membership required */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Page not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description The translation service could not be used */
                502: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/workspaces/{workspaceId}/wiki/process-expirations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Process expired Wiki Verifications and send Inbox reminders to verification owners */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Expiration processing summary */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProcessVerificationExpiryResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Service health check
         * @description Returns server liveness and dependency health status.
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Service is healthy or degraded */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HealthResponse"];
                    };
                };
                /** @description Service unavailable */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/backups": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List verified host backup snapshots under BACKUP_ROOT */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Host backup snapshots */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HostBackupListResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        /** Create a SHA-256 verified host backup snapshot */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateHostBackupRequest"];
                };
            };
            responses: {
                /** @description Host backup snapshot created */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreateHostBackupResponse"];
                    };
                };
                /** @description Invalid backup request */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/diagnostics/network": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Inspect bind address, LAN interfaces, TLS posture, and LAN HTTPS PWA/WebAuthn readiness */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Host network and TLS diagnostics */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HostNetworkDiagnosticsResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/dr/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read Tier-3 rclone remotes (redacted), backup/mirror schedule, and recent drills */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Host DR configuration and recent restore drill reports */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HostDrConfigResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        /** Update nightly backup and Obsidian export mirror schedule configuration */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateHostDrScheduleRequest"];
                };
            };
            responses: {
                /** @description Updated DR schedule configuration */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HostDrScheduleConfig"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/dr/remotes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create or update an encrypted Tier-3 rclone remote (secrets redacted in responses) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpsertRcloneRemoteRequest"];
                };
            };
            responses: {
                /** @description Saved Tier-3 rclone remote summary (secrets redacted) */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RcloneRemoteSummary"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/dr/remotes/{remoteId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete a configured Tier-3 rclone remote */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    remoteId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Remote deleted */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeleteRcloneRemoteResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Remote not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/dr/remotes/{remoteId}/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Validate and test connectivity to a configured Tier-3 rclone remote (redacted) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    remoteId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Connectivity test result */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RcloneRemoteTestResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Remote not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/dr/restore-drill": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Trigger an on-demand 5-gate disaster recovery restore drill on a backup snapshot */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RunRestoreDrillRequest"];
                };
            };
            responses: {
                /** @description 5-gate restore drill report */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HostRestoreDrillReport"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Backup snapshot not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/dr/restore-drills": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List historical 5-gate disaster recovery restore drill reports */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Restore drill history */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HostRestoreDrillListResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/gdrive/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read Google Drive Tier-2/3 configuration (redacted), zero-CASA attestation, and copy-ready snippets */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Google Drive Tier-2/3 configuration */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GDriveConfigResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        /** Save Google Drive Tier-2/3 configuration with AES-256-GCM keyring-encrypted BYO OAuth or rclone S3 bridge secrets */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpsertGDriveConfigRequest"];
                };
            };
            responses: {
                /** @description Updated Google Drive Tier-2/3 configuration (all secrets redacted) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GDriveConfigResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/gdrive/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Run live Google Drive connectivity, folder writeability, and storage quota test (or rclone serve s3 probe) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TestGDriveConnectivityRequest"];
                };
            };
            responses: {
                /** @description Live Google Drive connectivity & quota test result */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GDriveTestResult"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/mode-switch/execute": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Verify transfer snapshot + migration integrity and execute a guided host mode switch */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["HostModeSwitchExecuteRequest"];
                };
            };
            responses: {
                /** @description Verified host mode switch completed */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HostModeSwitchExecuteResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Snapshot or blob migration integrity check failed */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/mode-switch/plan": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Generate a verified Offline -> Local Host -> NAS/VPS mode-switch plan with SHA-256 snapshot */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["HostModeSwitchPlanRequest"];
                };
            };
            responses: {
                /** @description Verified host mode switch plan */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HostModeSwitchPlanResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Inspect host-level runtime status, Postgres engine health, disk usage, and control-plane trust boundary posture (works in bootstrap mode when DB is stopped) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Host control-plane status */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HostStatusResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/storage/cutover": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Switch active BlobStore driver (hard-locked with 409 if failed > 0 or SHA-256 verification incomplete) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StorageCutoverRequest"];
                };
            };
            responses: {
                /** @description Active storage driver switched after verified migration */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["StorageCutoverResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Cutover refused because migration failed or lacks SHA-256 verification */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/storage/migrations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List storage migration jobs and active BlobStore driver summary */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Active storage config and migration job list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["StorageMigrationListResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        /** Run dry-run scan or mandatory SHA-256 verified BlobStore migration */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StartStorageMigrationRequest"];
                };
            };
            responses: {
                /** @description Completed storage migration job result */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["StorageMigrationJob"];
                    };
                };
                /** @description Accepted asynchronous storage migration job */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["StorageMigrationJob"];
                    };
                };
                /** @description Invalid storage target configuration or verify=false on live migration */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/storage/migrations/{jobId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Poll live byte/count progress and failure diagnostics for a storage migration job */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    jobId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Storage migration job state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["StorageMigrationJob"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Storage migration job not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/updates/check": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Check GitHub Releases for latest stable Yesson tag (zero outbound calls in Local-only mode) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Latest stable release comparison or Local-only zero-egress notice */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HostUpdatesCheckResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/upgrade/prepare": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create mandatory pre-upgrade backup snapshot and prepare safe upgrade plan */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PrepareHostUpgradeRequest"];
                };
            };
            responses: {
                /** @description Pre-upgrade backup created and upgrade prepared */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PrepareHostUpgradeResponse"];
                    };
                };
                /** @description Invalid upgrade target version */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/upgrade/rollback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Verify snapshot manifest integrity and execute 1-click rollback to a previous backup */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RollbackHostUpgradeRequest"];
                };
            };
            responses: {
                /** @description Rollback verified and applied */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RollbackHostUpgradeResponse"];
                    };
                };
                /** @description Invalid backup identifier */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Backup snapshot not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/host-admin/upgrade/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read host upgrade and rollback state */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Host upgrade state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HostUpgradeStatusResponse"];
                    };
                };
                /** @description Missing or invalid host-admin credentials */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Workspace session cookie forbidden or loopback constraint violated */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/blobs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Stream-upload a media/file asset to BlobStore with SHA-256 deduplication */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Uploaded blob asset metadata */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["BlobAsset"];
                    };
                };
                /** @description Validation error */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/blobs/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Safely serve a blob asset with Range, ETag, and CSP/Content-Disposition headers */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Full blob content stream */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Partial blob content stream (HTTP Range) */
                206: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Not modified (ETag match) */
                304: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Blob asset not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/blocks/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Permanently delete a block */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Block permanently deleted */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PermanentDeleteResponse"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/blocks/{id}/move": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Move or reorder a block using fractional indexing */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["MoveBlockRequest"];
                };
            };
            responses: {
                /** @description Moved block metadata */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Block"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/blocks/{id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Restore a block and its subtree from Trash */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["BlockMutationWorkspaceBody"];
                };
            };
            responses: {
                /** @description Restored block metadata */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Block"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/blocks/{id}/trash": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Soft-delete a block and its subtree to Trash */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["BlockMutationWorkspaceBody"];
                };
            };
            responses: {
                /** @description Soft-deleted block metadata */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Block"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/inbox": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Inbox notifications (Unread/All/Archived) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Inbox notifications list and unread count */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["InboxNotificationListResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/inbox/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Mark an Inbox notification read/unread or archived/unarchived */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateInboxNotificationRequest"];
                };
            };
            responses: {
                /** @description Updated notification */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["InboxNotification"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/internal/notifications/process": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Process event_outbox into Inbox notifications */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Notification worker processing stats */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProcessNotificationsResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/notifications/send-digests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Send pending SMTP email digests for unread Inbox notifications */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Email digest delivery stats */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SendEmailDigestResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/pages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a page or block */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreatePageRequest"];
                };
            };
            responses: {
                /** @description Created page metadata */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Block"];
                    };
                };
                /** @description Validation error */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/pages/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get page metadata */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Page metadata */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Block"];
                    };
                };
                /** @description Not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Update page metadata or settings */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdatePageRequest"];
                };
            };
            responses: {
                /** @description Updated page metadata */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Block"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/internal/pages/{id}/duplicate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Duplicate a page including its Yjs content */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["DuplicatePageRequest"];
                };
            };
            responses: {
                /** @description Duplicated page metadata */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Block"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/pages/{id}/snapshots": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List unlimited version history snapshots for a page */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description List of page snapshots (unlimited history) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PageSnapshotListResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/pages/{id}/snapshots/{snapshotId}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Restore a page to a historical snapshot with pre-restore checkpoint */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RestoreSnapshotRequest"];
                };
            };
            responses: {
                /** @description Restored snapshot confirmation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RestoreSnapshotResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/reminders": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List reminders for a workspace/user */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Reminders list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ReminderListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Schedule a reminder */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateReminderRequest"];
                };
            };
            responses: {
                /** @description Scheduled reminder */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Reminder"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/search": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Search workspace pages and blocks (FTS + pg_trgm + unaccent, zero AI) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SearchQuery"];
                };
            };
            responses: {
                /** @description Ranked search results */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SearchResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/unfurl": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSRF-hardened OpenGraph & oEmbed URL unfurler */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UnfurlRequest"];
                };
            };
            responses: {
                /** @description Unfurled URL metadata */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UnfurlResponse"];
                    };
                };
                /** @description Invalid or SSRF-blocked URL */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/users/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Update the signed-in user's display name and avatar */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateCurrentUserProfileRequest"];
                };
            };
            responses: {
                /** @description Updated user record */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description Invalid display name or avatar URL */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
                /** @description Authentication required */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/oauth/authorize": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Issue an OAuth 2.1 + PKCE (S256) authorization code after user consent */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["OAuthAuthorizeRequest"];
                };
            };
            responses: {
                /** @description Issued short-lived authorization code */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["OAuthAuthorizeResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/oauth/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Revoke an OAuth access or refresh token */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["OAuthRevokeRequest"];
                };
            };
            responses: {
                /** @description Revocation acknowledgement */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            revoked: boolean;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/oauth/token": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Exchange an OAuth 2.1 + PKCE authorization code or refresh token for Bearer tokens */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["OAuthTokenRequest"];
                };
            };
            responses: {
                /** @description Notion-compatible OAuth token response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["OAuthTokenResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/scim/v2/Groups": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List or filter workspace permission groups via SCIM 2.0 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description SCIM ListResponse of Groups */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/scim+json": components["schemas"]["ScimListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create a workspace permission group via SCIM 2.0 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/scim+json": components["schemas"]["ScimGroup"];
                };
            };
            responses: {
                /** @description Created SCIM Group */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/scim+json": components["schemas"]["ScimGroup"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/scim/v2/Groups/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Sync permission group name or membership via SCIM 2.0 PATCH */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/scim+json": components["schemas"]["ScimPatchRequest"];
                };
            };
            responses: {
                /** @description Updated SCIM Group */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/scim+json": components["schemas"]["ScimGroup"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/scim/v2/ServiceProviderConfig": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** SCIM 2.0 ServiceProviderConfig discovery document (RFC 7643) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description SCIM ServiceProviderConfig */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/scim/v2/Users": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List or filter workspace members via SCIM 2.0 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description SCIM ListResponse of Users */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/scim+json": components["schemas"]["ScimListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Provision a workspace member via SCIM 2.0 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/scim+json": components["schemas"]["ScimUser"];
                };
            };
            responses: {
                /** @description Provisioned SCIM User */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/scim+json": components["schemas"]["ScimUser"];
                    };
                };
                /** @description SCIM uniqueness conflict */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/scim+json": components["schemas"]["ScimError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/scim/v2/Users/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Update, suspend, or reactivate a workspace member via SCIM 2.0 PATCH */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/scim+json": components["schemas"]["ScimPatchRequest"];
                };
            };
            responses: {
                /** @description Updated SCIM User */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/scim+json": components["schemas"]["ScimUser"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/v1/blocks/{block_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Retrieve a block (Notion API compatible) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Block object */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionBlock"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        /** Delete/trash a block (Notion API compatible) */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deleted block */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionBlock"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Update a block (Notion API compatible) */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Updated block */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionBlock"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/v1/blocks/{block_id}/children": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Retrieve block children with cursor pagination (Notion API compatible) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Block children list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionListResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Append block children (Notion API compatible) */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotionAppendBlockChildrenRequest"];
                };
            };
            responses: {
                /** @description Appended blocks list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionListResponse"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/v1/comments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List unresolved comments on a block/page (Notion API compatible) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated comments list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionListResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Create a comment on a page or discussion (Notion API compatible) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotionCreateCommentRequest"];
                };
            };
            responses: {
                /** @description Created comment */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionComment"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/data_sources/{data_source_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Retrieve a data source (2025-09-03+) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Data source object */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionDataSource"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Update a data source (2025-09-03+) */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotionUpdateDatabaseRequest"];
                };
            };
            responses: {
                /** @description Updated data source */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionDataSource"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/v1/data_sources/{data_source_id}/query": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Query a data source with Notion filter/sort JSON (2025-09-03+) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotionQueryDatabaseRequest"];
                };
            };
            responses: {
                /** @description Paginated rows list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionListResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/data_sources/{data_source_id}/templates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List data source templates (2025-09-03+) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated templates list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionListResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/databases": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a database (Notion API compatible) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotionCreateDatabaseRequest"];
                };
            };
            responses: {
                /** @description Created database */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionDatabase"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/databases/{database_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Retrieve a database (Notion API compatible) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Database object */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionDatabase"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Update a database (Notion API compatible) */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotionUpdateDatabaseRequest"];
                };
            };
            responses: {
                /** @description Updated database */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionDatabase"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/v1/databases/{database_id}/query": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Query a database with Notion filter/sort JSON (Notion API compatible) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotionQueryDatabaseRequest"];
                };
            };
            responses: {
                /** @description Paginated rows list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionListResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/graph/neighbors": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Retrieve bot-ACL-filtered local graph neighborhood around a page */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Local graph neighborhood */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GraphResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/meta": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Server metadata and capabilities
         * @description Returns Yesson server version, API contract version, and enabled capabilities.
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Server metadata */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MetaResponse"];
                    };
                };
                /** @description Internal server error */
                500: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a page (Notion API compatible) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotionCreatePageRequest"];
                };
            };
            responses: {
                /** @description Created page */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionPage"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pages/{page_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Retrieve a page (Notion API compatible) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Page object */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionPage"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        /** Delete/trash a page (Notion API compatible) */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Trashed page */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionPage"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Update page properties, icon, cover, or trash state (Notion API compatible) */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotionUpdatePageRequest"];
                };
            };
            responses: {
                /** @description Updated page */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionPage"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/v1/pages/{page_id}/backlinks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List bot-ACL-filtered backlinks referencing a page */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Backlinks list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["BacklinksResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pages/{page_id}/move": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Move a page to a new parent (Notion API compatible) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotionMovePageRequest"];
                };
            };
            responses: {
                /** @description Moved page */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionPage"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pages/{page_id}/properties/{property_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Retrieve a page property item (Notion API compatible) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Property item or paginated list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            [key: string]: unknown;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/retrieval/blocks/{id}/window": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Retrieve bounded surrounding sibling/child blocks around a target block UUID with token ceiling */
        get: {
            parameters: {
                query?: {
                    after?: number | null;
                    before?: number | null;
                    include_children?: "true" | "false";
                    max_tokens?: number;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Bounded block window with provenance envelope */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RetrievalBlockWindowResponse"];
                    };
                };
                /** @description Invalid block ID or query parameter */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
                /** @description Unauthorized Bearer token */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
                /** @description Missing required read_retrieval scope/capability */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
                /** @description Block not found or not shared with integration (zero-leak) */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/retrieval/graph": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Query bot-ACL-filtered 1..3 hop knowledge graph neighborhood (links, backlinks & database relations) */
        get: {
            parameters: {
                query?: {
                    center_id?: string;
                    depth?: number;
                    direction?: "both" | "incoming" | "outgoing" | "in" | "out";
                    include_relations?: "true" | "false";
                    max_edges?: number;
                    max_nodes?: number;
                    page_id?: string;
                    query?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Bot-ACL-filtered local knowledge graph with backlinks and provenance */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RetrievalGraphResponse"];
                    };
                };
                /** @description Missing page_id/query or invalid parameter */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
                /** @description Unauthorized Bearer token */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
                /** @description Missing required read_retrieval scope/capability */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
                /** @description Target page not found or not shared with integration (zero-leak) */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/retrieval/pages/{id}/outline": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Retrieve compact page outline (title, properties, heading tree, block counts & token estimate) before full read */
        get: {
            parameters: {
                query?: {
                    include_properties?: "true" | "false";
                    max_headings?: number;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Bot-ACL-enforced page outline with heading tree and token estimate */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RetrievalPageOutlineResponse"];
                    };
                };
                /** @description Invalid page ID or query parameter */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
                /** @description Unauthorized Bearer token */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
                /** @description Missing required read_retrieval scope/capability */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
                /** @description Page not found or not shared with integration (zero-leak) */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/retrieval/search": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Execute bot-ACL-enforced hybrid/lexical retrieval returning cited chunks and untrusted-data provenance */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RetrievalSearchRequest"];
                };
            };
            responses: {
                /** @description Ranked bot-ACL-filtered cited chunks with provenance envelope */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RetrievalSearchResponse"];
                    };
                };
                /** @description Validation error */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
                /** @description Unauthorized Bearer token */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
                /** @description Missing required read_retrieval scope/capability */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionErrorEnvelope"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/search": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Search shared pages and databases (Notion API compatible) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotionSearchRequest"];
                };
            };
            responses: {
                /** @description Paginated search results */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionListResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List workspace users (Notion API compatible) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated users list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionListResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users/{user_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Retrieve a specific user (Notion API compatible) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description User object */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionUser"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Retrieve authenticated bot user (Notion API compatible) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Bot user object */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotionUser"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        AcceptGuestInviteRequest: {
            token: string;
            user_id?: string;
        };
        AddPageAction: {
            /** @default [] */
            assignments: components["schemas"]["AutomationPropertyAssignment"][];
            target_collection_id?: string | null;
            template_id?: string | null;
            /** @default Untitled */
            title: string;
            title_formula?: string | null;
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            type: "add_page";
        };
        AddPropertyRequest: {
            actor_id?: string | null;
            after_property_id?: string | null;
            before_property_id?: string | null;
            config?: {
                [key: string]: unknown;
            };
            /** @default true */
            is_visible: boolean;
            name: string;
            type: components["schemas"]["PropertyType"];
            workspace_id: string;
        };
        AddTeamspaceMemberRequest: {
            actor_id?: string | null;
            role?: components["schemas"]["TeamspaceMemberRole"];
            user_id: string;
            workspace_id: string;
        };
        AddWorkspaceGroupMemberRequest: {
            actor_id?: string | null;
            user_id: string;
            workspace_id: string;
        };
        AddWorkspaceMemberRequest: {
            actor_id?: string | null;
            role?: components["schemas"]["WorkspaceRole"];
            user_id: string;
            workspace_id: string;
        };
        AllowedEmailDomain: {
            /** @default true */
            auto_join: boolean;
            /**
             * @default member
             * @enum {string}
             */
            default_role: "member";
            domain: string;
            verification_token?: string;
            /** @default true */
            verified: boolean;
            /** Format: date-time */
            verified_at?: string | null;
        };
        /** @enum {string} */
        ApiErrorCode: "validation_error" | "unauthorized" | "forbidden" | "locked" | "not_found" | "conflict" | "rate_limited" | "internal_error" | "service_unavailable";
        ApiErrorEnvelope: {
            code: components["schemas"]["ApiErrorCode"];
            details?: {
                [key: string]: unknown;
            };
            message: string;
            /** @enum {string} */
            object: "error";
            request_id?: string;
            status: number;
        };
        AuditChainVerificationResponse: {
            failure_reason: string | null;
            first_corrupted_chain_seq: string | null;
            first_corrupted_event_id: string | null;
            genesis_hash: string;
            head_chain_seq: string | null;
            head_hash: string | null;
            total_events: number;
            valid: boolean;
            /** Format: date-time */
            verified_at: string;
            verified_events: number;
            workspace_id: string;
        };
        AuditEvent: {
            actor_email: string | null;
            actor_id: string | null;
            category: components["schemas"]["AuditEventCategory"];
            chain_seq: string;
            /** Format: date-time */
            created_at: string;
            event_hash: string;
            event_type: string;
            id: string;
            ip_address: string | null;
            metadata: {
                [key: string]: unknown;
            };
            /** Format: date-time */
            occurred_at: string;
            prev_hash: string;
            source_outbox_seq: string | null;
            summary: string;
            target_id: string | null;
            target_type: string | null;
            user_agent: string | null;
            workspace_id: string;
        };
        /** @enum {string} */
        AuditEventCategory: "auth" | "sso_scim" | "permissions" | "teamspace" | "wiki" | "content" | "export" | "publish" | "api_token" | "retention" | "security";
        AuditLogListResponse: {
            has_more: boolean;
            next_cursor: string | null;
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["AuditEvent"][];
            total_count: number;
        };
        AuditLogProcessResponse: {
            audit_events_created: number;
            events_processed: number;
        };
        AuditLogQuery: {
            actor_id?: string;
            category?: components["schemas"]["AuditEventCategory"];
            cursor?: string;
            /** Format: date-time */
            date_from?: string;
            /** Format: date-time */
            date_to?: string;
            event_type?: string;
            /** @default 50 */
            limit: number;
            search?: string;
            target_id?: string;
        };
        AuthSessionInfo: {
            /** Format: date-time */
            absolute_expires_at?: string;
            /** Format: date-time */
            expires_at: string;
            id: string;
            /** Format: date-time */
            last_activity_at?: string;
            /** Format: date-time */
            mfa_verified_at?: string | null;
            user_id: string;
        };
        AuthSessionResponse: {
            session: components["schemas"]["AuthSessionInfo"];
            token?: string;
            user: components["schemas"]["User"];
        };
        AutomationAction: components["schemas"]["EditPropertyAction"] | components["schemas"]["AddPageAction"] | components["schemas"]["EditPagesAction"] | components["schemas"]["SendNotificationAction"] | components["schemas"]["SendWebhookAction"];
        /**
         * @default any
         * @enum {string}
         */
        AutomationConditionOperator: "any" | "equals" | "not_equals" | "contains" | "is_empty" | "is_not_empty" | "gt" | "lt" | "gte" | "lte" | "status_group_is";
        /** @enum {string} */
        AutomationDynamicToken: "now" | "today" | "trigger_actor" | "trigger_page";
        AutomationPropertyAssignment: {
            property: string;
            value: components["schemas"]["AutomationValueSpec"];
        };
        AutomationPropertyCondition: {
            operator?: components["schemas"]["AutomationConditionOperator"];
            value?: unknown;
        };
        AutomationRule: {
            actions: components["schemas"]["AutomationAction"][];
            collection_id: string;
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            description: string;
            enabled: boolean;
            id: string;
            name: string;
            trigger: components["schemas"]["AutomationTrigger"];
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        AutomationRuleListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["AutomationRule"][];
        };
        AutomationRunLog: {
            actor_id: string | null;
            chain_depth: number;
            collection_id: string;
            /** Format: date-time */
            completed_at: string | null;
            error_message: string | null;
            id: string;
            rule_id: string | null;
            source: components["schemas"]["AutomationRunSource"];
            /** Format: date-time */
            started_at: string;
            status: components["schemas"]["AutomationRunStatus"];
            steps: components["schemas"]["AutomationStepResult"][];
            trigger_block_id: string | null;
            trigger_event_seq: string | null;
            visited_pairs: components["schemas"]["AutomationVisitedPair"][];
            workspace_id: string;
        };
        AutomationRunLogListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["AutomationRunLog"][];
        };
        /** @enum {string} */
        AutomationRunSource: "rule" | "button_property" | "button_block";
        /** @enum {string} */
        AutomationRunStatus: "running" | "succeeded" | "failed" | "cycle_stopped";
        AutomationStepResult: {
            action_type: string;
            details?: {
                [key: string]: unknown;
            };
            duration_ms: number;
            error?: string | null;
            index: number;
            status: components["schemas"]["AutomationStepStatus"];
            summary: string;
        };
        /** @enum {string} */
        AutomationStepStatus: "succeeded" | "failed" | "skipped";
        AutomationTrigger: {
            /** @enum {string} */
            type: "page_added";
        } | {
            condition?: components["schemas"]["AutomationPropertyCondition"];
            property_id?: string | null;
            /** @enum {string} */
            type: "property_edited";
        } | {
            from_value?: string | null;
            property_id?: string | null;
            /** @enum {string|null} */
            to_group?: "to_do" | "in_progress" | "complete" | null;
            to_value?: string | null;
            /** @enum {string} */
            type: "status_changed";
        };
        AutomationValueSpec: {
            /** @enum {string} */
            mode: "static";
            value?: unknown;
        } | {
            /** @enum {string} */
            mode: "dynamic";
            token: components["schemas"]["AutomationDynamicToken"];
        } | {
            expression: string;
            /** @enum {string} */
            mode: "formula";
        };
        AutomationVisitedPair: {
            block_id: string;
            rule_id: string;
        };
        BacklinkItem: {
            kind: components["schemas"]["LinkKind"];
            link_id: string;
            snippet: string;
            source_icon_cover: components["schemas"]["IconCover"];
            source_inner_block_id: string | null;
            source_page_id: string;
            source_parent_id: string | null;
            source_teamspace_id: string | null;
            source_title: string;
            /** Format: date-time */
            updated_at: string;
        };
        /** @enum {string} */
        BacklinksDisplayMode: "expanded" | "popover" | "off";
        BacklinksResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["BacklinkItem"][];
            target_page_id: string;
            total: number;
        };
        BlobAsset: {
            byte_size: number;
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            deduplicated?: boolean;
            id: string;
            mime_type: string;
            original_filename: string;
            sha256: components["schemas"]["Sha256Hex"];
            storage_key: string;
            url: string;
            workspace_id: string;
        };
        Block: {
            /** Format: date-time */
            archived_at: string | null;
            /** Format: date-time */
            created_at: string;
            created_by?: string | null;
            /** Format: date-time */
            deleted_at: string | null;
            icon_cover: components["schemas"]["IconCover"];
            id: string;
            is_locked: boolean;
            page_settings: components["schemas"]["PageSettings"];
            parent_id: string | null;
            properties: {
                [key: string]: unknown;
            };
            restrict_access: boolean;
            sort_key: string;
            teamspace_id: string | null;
            title: string;
            type: components["schemas"]["BlockType"];
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        BlockListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["Block"][];
        };
        BlockMutationWorkspaceBody: {
            actor_id?: string | null;
            workspace_id: string;
        };
        BlockProjection: {
            block_type: string;
            block_uuid: string;
            page_block_id: string;
            plain_text: string;
            position: number;
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        /** @enum {string} */
        BlockType: "page" | "database" | "row" | "block_ref";
        BootstrapStatusResponse: {
            bootstrap_token_required: boolean;
            bootstrapped: boolean;
            needs_bootstrap: boolean;
        };
        /** @enum {string} */
        BulkExportFormat: "markdown_csv" | "html" | "pdf";
        BulkExportJob: {
            archive_blob_id: string | null;
            archive_byte_size: number | null;
            archive_filename: string | null;
            assets_bundled: number;
            /** Format: date-time */
            completed_at: string | null;
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            databases_exported: number;
            download_url: string | null;
            error_message: string | null;
            format: components["schemas"]["BulkExportFormat"];
            id: string;
            include_subpages: boolean;
            pages_exported: number;
            pdf_page_format: components["schemas"]["PdfPageFormat"];
            progress_percent: number;
            root_block_id: string | null;
            scope: components["schemas"]["BulkExportScope"];
            /** Format: date-time */
            started_at: string | null;
            status: components["schemas"]["BulkExportJobStatus"];
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        BulkExportJobListResponse: {
            items: components["schemas"]["BulkExportJob"][];
        };
        /** @enum {string} */
        BulkExportJobStatus: "queued" | "running" | "completed" | "failed";
        /** @enum {string} */
        BulkExportScope: "workspace" | "page";
        ButtonAction: components["schemas"]["EditPropertyAction"] | components["schemas"]["AddPageAction"] | components["schemas"]["EditPagesAction"] | components["schemas"]["SendNotificationAction"] | components["schemas"]["SendWebhookAction"] | components["schemas"]["InsertBlocksAction"] | components["schemas"]["ShowConfirmationAction"] | components["schemas"]["OpenPageAction"];
        ButtonExecutionResponse: {
            created_page_ids: string[];
            edited_row_ids: string[];
            error_message: string | null;
            open_page_id: string | null;
            /** @enum {string|null} */
            open_page_peek: "side" | "center" | "full" | null;
            run_log_id: string | null;
            /** @enum {string} */
            status: "succeeded" | "failed";
            steps: components["schemas"]["AutomationStepResult"][];
        };
        ButtonInsertBlockItem: {
            checked?: boolean;
            icon?: string;
            level?: number;
            /** @default  */
            text: string;
            /** @enum {string} */
            type: "paragraph" | "heading" | "todo" | "bullet" | "callout" | "divider";
        };
        ChangePropertyTypeRequest: {
            actor_id?: string | null;
            config?: {
                [key: string]: unknown;
            };
            type: components["schemas"]["PropertyType"];
            workspace_id: string;
        };
        ChangePropertyTypeResponse: {
            migrated_rows: number;
            property: components["schemas"]["PropertyDef"];
        };
        ChartAggregateRequest: {
            actor_id?: string | null;
            aggregation?: components["schemas"]["ChartAggregationFn"];
            date_bucket?: components["schemas"]["ChartDateBucket"];
            filter?: components["schemas"]["DatabaseFilter"] & (Record<string, never> | null);
            group_by_property_id?: string | null;
            /** Format: date-time */
            now?: string;
            /** @default false */
            omit_zero_values: boolean;
            sort_by?: components["schemas"]["ChartSortBy"];
            /** @default UTC */
            timezone: string;
            view_id?: string;
            workspace_id: string;
            x_property_id: string;
            y_property_id?: string | null;
        };
        ChartAggregateResponse: {
            aggregation: components["schemas"]["ChartAggregationFn"];
            buckets: components["schemas"]["ChartBucket"][];
            group_by_property_id: string | null;
            query_ms: number;
            series: components["schemas"]["ChartSeriesDef"][];
            total_rows: number;
            x_property_id: string;
            y_property_id: string | null;
        };
        /** @enum {string} */
        ChartAggregationFn: "count" | "sum" | "avg" | "min" | "max";
        ChartBucket: {
            count: number;
            key: string;
            label: string;
            total: number;
            values: {
                [key: string]: number;
            };
        };
        /** @enum {string} */
        ChartColorPalette: "default" | "colorful" | "ocean" | "sunset" | "forest" | "monochrome";
        /** @enum {string} */
        ChartDateBucket: "day" | "week" | "month" | "quarter" | "year";
        ChartSeriesDef: {
            color?: string;
            key: string;
            label: string;
        };
        /** @enum {string} */
        ChartSortBy: "x_asc" | "x_desc" | "y_asc" | "y_desc";
        /** @enum {string} */
        ChartType: "vertical_bar" | "horizontal_bar" | "line" | "donut";
        Collection: {
            block_id: string;
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            default_template_id: string | null;
            dependencies_config?: components["schemas"]["DependenciesConfig"];
            description: string;
            icon_cover: components["schemas"]["IconCover"];
            id: string;
            is_inline: boolean;
            is_locked: boolean;
            page_layout?: components["schemas"]["PageLayoutConfig"];
            parent_id: string | null;
            sub_items_config?: components["schemas"]["SubItemsConfig"];
            tasks_config?: components["schemas"]["TasksDatabaseConfig"];
            teamspace_id: string | null;
            title: string;
            /** Format: date-time */
            updated_at: string;
            wiki_config?: components["schemas"]["WikiConfig"];
            workspace_id: string;
        };
        CollectionDetail: components["schemas"]["Collection"] & {
            properties: components["schemas"]["PropertyDef"][];
            templates: components["schemas"]["CollectionTemplate"][];
            views: components["schemas"]["CollectionView"][];
        };
        CollectionListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["Collection"][];
        };
        CollectionTemplate: {
            block_id: string;
            collection_id: string;
            /** Format: date-time */
            created_at: string;
            default_properties: {
                [key: string]: unknown;
            };
            id: string;
            is_default: boolean;
            name: string;
            recurrence?: components["schemas"]["TemplateRecurrence"];
            sort_key: string;
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        CollectionView: {
            collection_id: string;
            /** Format: date-time */
            created_at: string;
            default_template_id: string | null;
            filter: {
                [key: string]: unknown;
            };
            group_by: {
                [key: string]: unknown;
            } | null;
            id: string;
            name: string;
            properties_config: unknown[];
            sort_key: string;
            sorts: unknown[];
            sub_group_by: {
                [key: string]: unknown;
            } | null;
            type: components["schemas"]["CollectionViewType"];
            /** Format: date-time */
            updated_at: string;
            view_settings: {
                [key: string]: unknown;
            };
            workspace_id: string;
        };
        /** @enum {string} */
        CollectionViewType: "table" | "board" | "list" | "gallery" | "calendar" | "timeline" | "chart" | "feed" | "map" | "form" | "dashboard" | "custom";
        /** @enum {string} */
        CommentAnchorType: "page" | "block" | "inline" | "property";
        CommentAttachment: {
            blob_id?: string | null;
            id: string;
            mime_type: string;
            name: string;
            size_bytes: number;
            url: string;
        };
        CommentMessage: {
            attachments: components["schemas"]["CommentAttachment"][];
            author_id: string;
            body: string;
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            deleted_at: string | null;
            /** Format: date-time */
            edited_at: string | null;
            id: string;
            mentions: string[];
            reactions: components["schemas"]["CommentReactionGroup"][];
            thread_id: string;
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        CommentReaction: {
            /** Format: date-time */
            created_at: string;
            emoji: string;
            id: string;
            message_id: string;
            user_id: string;
            workspace_id: string;
        };
        CommentReactionGroup: {
            count: number;
            emoji: string;
            user_ids: string[];
        };
        CommentThread: {
            anchor_type: components["schemas"]["CommentAnchorType"];
            block_id: string | null;
            /** Format: date-time */
            created_at: string;
            created_by: string;
            id: string;
            inline_mark_id: string | null;
            messages: components["schemas"]["CommentMessage"][];
            page_id: string;
            property_id: string | null;
            quoted_text: string;
            /** Format: date-time */
            resolved_at: string | null;
            resolved_by: string | null;
            status: components["schemas"]["CommentThreadStatus"];
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        /** @enum {string} */
        CommentThreadStatus: "open" | "resolved";
        ConnectedTaskDatabase: {
            assignee_property_id: string;
            block_id: string;
            collection_id: string;
            due_date_property_id: string | null;
            icon: string | null;
            status_property_id: string;
            task_count: number;
            title: string;
        };
        ConnectPageIntegrationRequest: {
            actor_id?: string | null;
            integration_app_id: string;
            level?: components["schemas"]["PermissionLevel"];
            workspace_id: string;
        };
        ControlRagBackfillRequest: {
            /** @enum {string} */
            action: "pause" | "resume" | "cancel";
        };
        CreateAutomationRuleRequest: {
            actions: components["schemas"]["AutomationAction"][];
            actor_id?: string | null;
            /** @default  */
            description: string;
            /** @default true */
            enabled: boolean;
            name: string;
            trigger: components["schemas"]["AutomationTrigger"];
            workspace_id: string;
        };
        CreateBulkExportRequest: {
            actor_id?: string;
            format?: components["schemas"]["BulkExportFormat"];
            /** @default true */
            include_subpages: boolean;
            pdf_page_format?: components["schemas"]["PdfPageFormat"];
            root_block_id?: string | null;
            scope?: components["schemas"]["BulkExportScope"];
            /** @default false */
            wait: boolean;
            workspace_id: string;
        };
        CreateCollectionRequest: {
            actor_id?: string | null;
            block_id?: string;
            /** @default Table */
            default_view_name: string;
            default_view_type?: components["schemas"]["CollectionViewType"];
            /** @default  */
            description: string;
            icon_cover?: components["schemas"]["IconCover"];
            id?: string;
            /** @default false */
            is_inline: boolean;
            parent_id?: string | null;
            /** @default [] */
            properties: components["schemas"]["InitialPropertyInput"][];
            teamspace_id?: string | null;
            /** @default Untitled Database */
            title: string;
            title_property_id?: string;
            /** @default Name */
            title_property_name: string;
            workspace_id: string;
        };
        CreateCollectionViewRequest: {
            actor_id?: string | null;
            after_view_id?: string | null;
            before_view_id?: string | null;
            /** @default null */
            default_template_id: string | null;
            /** @default {} */
            filter: {
                [key: string]: unknown;
            };
            /** @default null */
            group_by: {
                [key: string]: unknown;
            } | null;
            name: string;
            /** @default [] */
            properties_config: unknown[];
            /** @default [] */
            sorts: unknown[];
            /** @default null */
            sub_group_by: {
                [key: string]: unknown;
            } | null;
            type?: components["schemas"]["CollectionViewType"];
            /** @default {} */
            view_settings: {
                [key: string]: unknown;
            };
            workspace_id: string;
        };
        CreateCommentReplyRequest: {
            /** @default [] */
            attachments: components["schemas"]["CommentAttachment"][];
            author_id?: string;
            body: string;
            /** @default [] */
            mentions: string[];
            workspace_id: string;
        };
        CreateCommentThreadRequest: {
            anchor_type?: components["schemas"]["CommentAnchorType"];
            /** @default [] */
            attachments: components["schemas"]["CommentAttachment"][];
            author_id?: string;
            block_id?: string | null;
            body: string;
            inline_mark_id?: string | null;
            /** @default [] */
            mentions: string[];
            property_id?: string | null;
            /** @default  */
            quoted_text: string;
            workspace_id: string;
        };
        CreateDatabaseRowRequest: {
            actor_id?: string | null;
            after_row_id?: string | null;
            before_row_id?: string | null;
            icon_cover?: components["schemas"]["IconCover"];
            id?: string;
            page_settings?: components["schemas"]["PageSettings"];
            /** @default {} */
            properties: {
                [key: string]: unknown;
            };
            /** @default false */
            skip_default_template: boolean;
            template_id?: string | null;
            title?: string;
            view_id?: string | null;
            workspace_id: string;
        };
        CreateGuestInviteRequest: {
            actor_id?: string | null;
            block_id: string;
            /** Format: email */
            email: string;
            /** @default 30 */
            expires_in_days: number;
            permission_level?: components["schemas"]["PermissionLevel"];
            workspace_id: string;
        };
        CreateHostBackupRequest: {
            /** @default true */
            include_blobs: boolean;
            kind?: components["schemas"]["HostBackupKind"];
            label?: string;
        };
        CreateHostBackupResponse: {
            bootstrap_mode: boolean;
            snapshot: components["schemas"]["HostBackupSnapshotSummary"];
        };
        CreateInboxNotificationRequest: {
            actor_id?: string | null;
            block_uuid?: string | null;
            /** @default  */
            body: string;
            kind: components["schemas"]["NotificationKind"];
            page_id?: string | null;
            reminder_id?: string | null;
            title: string;
            user_id: string;
            workspace_id: string;
        };
        CreateIntegrationRequest: {
            actor_id?: string | null;
            capabilities?: components["schemas"]["IntegrationCapabilities"];
            /** @default  */
            description: string;
            /** Format: uri */
            icon_url?: string | null;
            kind?: components["schemas"]["IntegrationKind"];
            name: string;
            /** @default [] */
            redirect_uris: string[];
            workspace_id: string;
        };
        CreateIntegrationResponse: {
            client_secret: string | null;
            integration: components["schemas"]["IntegrationApp"];
            secret: string | null;
        };
        CreatePageRequest: {
            actor_id?: string | null;
            after_block_id?: string | null;
            before_block_id?: string | null;
            icon_cover?: components["schemas"]["IconCover"];
            id?: string;
            page_settings?: components["schemas"]["PageSettings"];
            parent_id?: string | null;
            teamspace_id?: string | null;
            /** @default  */
            title: string;
            type?: components["schemas"]["BlockType"];
            workspace_id: string;
        };
        CreateReminderRequest: {
            block_uuid?: string | null;
            id?: string;
            page_id: string;
            /** Format: date-time */
            remind_at: string;
            /** @default  */
            title: string;
            user_id: string;
            workspace_id: string;
        };
        CreateScimTokenRequest: {
            actor_id?: string | null;
            name: string;
        };
        CreateScimTokenResponse: {
            bearer_token: string;
            token: components["schemas"]["ScimTokenSummary"];
        };
        CreateSnapshotRequest: {
            actor_id?: string | null;
            label?: string | null;
            title?: string;
            workspace_id: string;
            yjs_state_base64?: string;
        };
        CreateSsoProviderRequest: {
            actor_id?: string | null;
            default_role?: components["schemas"]["SsoDefaultRole"];
            /** @default true */
            enabled: boolean;
            /** @default true */
            jit_provisioning: boolean;
            name: string;
            /** Format: uri */
            oidc_authorization_endpoint?: string | null;
            oidc_client_id?: string | null;
            oidc_client_secret?: string | null;
            /** Format: uri */
            oidc_issuer_url?: string | null;
            /** Format: uri */
            oidc_jwks_uri?: string | null;
            /** @default openid email profile */
            oidc_scopes: string;
            /** Format: uri */
            oidc_token_endpoint?: string | null;
            /** Format: uri */
            oidc_userinfo_endpoint?: string | null;
            preset?: components["schemas"]["SsoPreset"];
            protocol: components["schemas"]["SsoProtocol"];
            /** @default 120 */
            saml_clock_skew_seconds: number;
            saml_idp_certificate_pem?: string | null;
            saml_idp_entity_id?: string | null;
            saml_metadata_xml?: string | null;
            saml_name_id_format?: string | null;
            saml_sp_entity_id?: string | null;
            /** Format: uri */
            saml_sso_url?: string | null;
            /** @default true */
            saml_want_assertions_signed: boolean;
        };
        CreateTeamspaceRequest: {
            actor_id?: string | null;
            /** @default  */
            description: string;
            /** @default 🏛️ */
            icon: string;
            id?: string;
            /** @default false */
            is_default: boolean;
            name: string;
            security_policy?: components["schemas"]["TeamspaceSecurityPolicy"];
            visibility?: components["schemas"]["TeamspaceVisibility"];
            workspace_id: string;
        };
        CreateWebhookSubscriptionRequest: {
            actor_id?: string;
            /** @default  */
            description: string;
            events: components["schemas"]["WebhookEventType"][];
            /** Format: uri */
            url: string;
            workspace_id: string;
        };
        CreateWebhookSubscriptionResponse: {
            signing_secret: string;
            subscription: components["schemas"]["WebhookSubscription"];
        };
        CreateWorkspaceCustomEmojiRequest: {
            media_url: string;
            shortcode: components["schemas"]["EmojiShortcode"];
        };
        CreateWorkspaceGroupRequest: {
            actor_id?: string | null;
            /** @default  */
            description: string;
            /** @default 👥 */
            icon: string;
            name: string;
            workspace_id: string;
        };
        CreateWorkspaceRequest: {
            name: string;
            slug: string;
        };
        CsvExportRequest: {
            actor_id?: string | null;
            /**
             * @default view
             * @enum {string}
             */
            scope: "view" | "full";
            /** @default UTC */
            timezone: string;
            view_id?: string | null;
            workspace_id: string;
        };
        CsvImportColumnMapping: {
            config?: {
                [key: string]: unknown;
            };
            /** @default false */
            is_primary: boolean;
            name: string;
            /** @default false */
            skip: boolean;
            source_index: number;
            type: components["schemas"]["PropertyType"];
        };
        CsvImportPreviewColumn: {
            header: string;
            inferred_config: {
                [key: string]: unknown;
            };
            inferred_type: components["schemas"]["PropertyType"];
            is_primary: boolean;
            non_empty_count: number;
            sample_values: string[];
            source_index: number;
        };
        CsvImportPreviewRequest: {
            csv: string;
        };
        CsvImportPreviewResponse: {
            columns: components["schemas"]["CsvImportPreviewColumn"][];
            row_count: number;
            sample_rows: string[][];
        };
        CsvImportRequest: {
            actor_id?: string | null;
            columns?: components["schemas"]["CsvImportColumnMapping"][];
            csv: string;
            /** @default false */
            is_inline: boolean;
            parent_id?: string | null;
            teamspace_id?: string | null;
            /** @default Imported CSV */
            title: string;
            workspace_id: string;
        };
        CsvImportResponse: {
            collection: components["schemas"]["CollectionDetail"];
            created_properties: number;
            imported_rows: number;
        };
        CsvMergeColumnMapping: {
            /** @enum {string} */
            action: "match" | "create" | "skip";
            config?: {
                [key: string]: unknown;
            };
            name?: string;
            source_index: number;
            target_property_id?: string | null;
            type?: components["schemas"]["PropertyType"];
        };
        CsvMergeRequest: {
            actor_id?: string | null;
            column_mappings?: components["schemas"]["CsvMergeColumnMapping"][];
            csv: string;
            workspace_id: string;
        };
        CsvMergeResponse: {
            collection: components["schemas"]["CollectionDetail"];
            created_properties: number;
            matched_columns: number;
            merged_rows: number;
            skipped_columns: number;
        };
        CustomViewConfig: {
            /** @default false */
            allowWrites: boolean;
            editorMode?: components["schemas"]["CustomViewEditorMode"];
            /** @default 480 */
            height: number;
            /** @default  */
            html: string;
            templateId?: components["schemas"]["CustomViewTemplateId"];
            /** @default Status Matrix */
            templateLabel: string;
        };
        /** @enum {string} */
        CustomViewEditorMode: "preview" | "code" | "split";
        /** @enum {string} */
        CustomViewTemplateId: "blank" | "status_matrix" | "priority_scorecard" | "compact_asset_grid";
        DashboardChartWidgetConfig: {
            aggregation?: components["schemas"]["ChartAggregationFn"];
            chart_type?: components["schemas"]["ChartType"];
            date_bucket?: components["schemas"]["ChartDateBucket"];
            filter?: components["schemas"]["DatabaseFilter"] & (Record<string, never> | null);
            /** @default null */
            group_by_property_id: string | null;
            /** @default false */
            omit_zero_values: boolean;
            palette?: components["schemas"]["ChartColorPalette"];
            /** @default false */
            show_data_labels: boolean;
            /** @default true */
            show_legend: boolean;
            sort_by?: components["schemas"]["ChartSortBy"];
            /** @default null */
            x_property_id: string | null;
            /** @default null */
            y_property_id: string | null;
        };
        /** @enum {string} */
        DashboardEmbeddedViewType: "table" | "board" | "list" | "calendar";
        /** @enum {string} */
        DashboardKpiAggregation: "count" | "sum" | "avg" | "min" | "max" | "percent_checked";
        DashboardKpiConfig: {
            accent_color?: components["schemas"]["PropertyOptionColor"];
            aggregation?: components["schemas"]["DashboardKpiAggregation"];
            filter?: components["schemas"]["DatabaseFilter"] & (Record<string, never> | null);
            /** @default  */
            prefix: string;
            /** @default null */
            property_id: string | null;
            /** @default  */
            suffix: string;
        };
        DashboardLinkedViewConfig: {
            filter?: components["schemas"]["DatabaseFilter"] & (Record<string, never> | null);
            /** @default 10 */
            limit: number;
            /** @default null */
            source_collection_id: string | null;
            view_type?: components["schemas"]["DashboardEmbeddedViewType"];
        };
        DashboardViewConfig: {
            shared_filter?: components["schemas"]["DatabaseFilter"] & (Record<string, never> | null);
            /** @default true */
            show_filter_bar: boolean;
            /** @default [] */
            widgets: components["schemas"]["DashboardWidget"][];
        };
        DashboardWidget: {
            /** @default 4 */
            colSpan: number;
            id: string;
            /** @enum {string} */
            kind: "kpi";
            kpi: components["schemas"]["DashboardKpiConfig"];
            /** @default 1 */
            rowSpan: number;
            title: string;
        } | {
            chart: components["schemas"]["DashboardChartWidgetConfig"];
            /** @default 6 */
            colSpan: number;
            id: string;
            /** @enum {string} */
            kind: "chart";
            /** @default 2 */
            rowSpan: number;
            title: string;
        } | {
            /** @default 12 */
            colSpan: number;
            id: string;
            /** @enum {string} */
            kind: "linked_view";
            linked_view: components["schemas"]["DashboardLinkedViewConfig"];
            /** @default 2 */
            rowSpan: number;
            title: string;
        };
        /** @enum {string} */
        DashboardWidgetKind: "kpi" | "chart" | "linked_view";
        /** @description Recursive nested AND/OR filter tree or leaf FilterCondition */
        DatabaseFilter: Record<string, never>;
        DatabaseGroupBy: {
            date_granularity?: components["schemas"]["DateGroupGranularity"];
            direction?: components["schemas"]["SortDirection"];
            /** @default false */
            hide_empty: boolean;
            property_id: string;
            /**
             * @default option
             * @enum {string}
             */
            status_by: "option" | "group";
        };
        DatabaseQueryRequest: {
            actor_id?: string | null;
            aggregations?: {
                [key: string]: components["schemas"]["SummaryCalculation"];
            };
            cursor?: string | null;
            filter?: components["schemas"]["DatabaseFilter"] & (Record<string, never> | null);
            group_by?: components["schemas"]["DatabaseGroupBy"] & (Record<string, never> | null);
            /** @default true */
            include_total: boolean;
            /** Format: date-time */
            now?: string;
            /** @default 100 */
            page_size: number;
            sorts?: components["schemas"]["DatabaseSort"][];
            sub_group_by?: components["schemas"]["DatabaseGroupBy"] & (Record<string, never> | null);
            /** @default UTC */
            timezone: string;
            view_id?: string;
            workspace_id: string;
        };
        DatabaseQueryResponse: {
            aggregations?: {
                [key: string]: unknown;
            };
            groups?: components["schemas"]["QueryGroupBucket"][];
            has_more: boolean;
            next_cursor: string | null;
            /** @enum {string} */
            object: "list";
            query_ms: number;
            results: components["schemas"]["DatabaseRow"][];
            total: number | null;
        };
        DatabaseRow: {
            /** Format: date-time */
            archived_at: string | null;
            collection_id: string;
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            /** Format: date-time */
            deleted_at: string | null;
            icon_cover: components["schemas"]["IconCover"];
            id: string;
            is_locked: boolean;
            page_settings: components["schemas"]["PageSettings"];
            parent_id: string;
            properties: {
                [key: string]: unknown;
            };
            sort_key: string;
            teamspace_id: string | null;
            title: string;
            /** @enum {string} */
            type: "row";
            /** Format: date-time */
            updated_at: string;
            updated_by: string | null;
            workspace_id: string;
        };
        DatabaseRowListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["DatabaseRow"][];
            total: number;
        };
        DatabaseSort: {
            direction?: components["schemas"]["SortDirection"];
            /** @enum {string} */
            nulls?: "first" | "last";
            property_id: string;
        };
        /**
         * @default month
         * @enum {string}
         */
        DateGroupGranularity: "day" | "week" | "month" | "year" | "relative";
        DatePropertyValue: {
            end?: string | null;
            include_time?: boolean;
            reminder?: components["schemas"]["DateReminder"];
            start: string;
            timezone?: string | null;
        };
        DateReminder: {
            /** @enum {string} */
            unit: "at_time" | "minute" | "hour" | "day" | "week";
            value: number;
        } | null;
        DeleteDatabaseResourceResponse: {
            /** @enum {boolean} */
            deleted: true;
            id: string;
        };
        DeletePasskeyResponse: {
            /** @enum {boolean} */
            deleted: true;
            id: string;
        };
        DeleteRcloneRemoteResponse: {
            /** @enum {boolean} */
            deleted: true;
            remote_id: string;
        };
        /** @default null */
        DependenciesConfig: {
            blocked_by_property_id: string;
            blocking_property_id: string;
            date_property_id: string | null;
            enabled: boolean;
            shift_mode?: components["schemas"]["DependencyShiftMode"];
        } | null;
        DependencyShiftEntry: {
            delta_days: number;
            next_end: string;
            next_start: string;
            previous_end: string;
            previous_start: string;
            row_id: string;
        };
        /**
         * @default shift_only_when_overlapping
         * @enum {string}
         */
        DependencyShiftMode: "shift_only_when_overlapping" | "shift_and_maintain_time" | "do_not_shift";
        /** @enum {string} */
        DigestCadence: "instant" | "daily" | "weekly" | "off";
        DuplicatePageRequest: {
            actor_id?: string | null;
            parent_id?: string | null;
            target_workspace_id?: string;
            title?: string;
            workspace_id: string;
        };
        DuplicatePublicPageRequest: {
            actor_id?: string;
            target_parent_id?: string | null;
            target_workspace_id: string;
        };
        DuplicatePublicPageResponse: {
            cloned_block_count: number;
            cloned_block_ids: string[];
            root_block_id: string;
            target_workspace_id: string;
        };
        EditPagesAction: {
            assignments: components["schemas"]["AutomationPropertyAssignment"][];
            filter?: {
                [key: string]: unknown;
            } | null;
            /** @default 100 */
            max_pages: number;
            target_collection_id?: string | null;
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            type: "edit_pages";
        };
        EditPropertyAction: {
            assignments: components["schemas"]["AutomationPropertyAssignment"][];
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            type: "edit_property";
        };
        EditPublicPageContentRequest: {
            actor_id?: string;
            markdown?: string;
            page_id?: string;
            title?: string;
        };
        EffectivePermissionCapabilities: {
            can_comment: boolean;
            can_delete: boolean;
            can_edit: boolean;
            can_edit_content: boolean;
            can_read: boolean;
            can_share: boolean;
        };
        /** @enum {string} */
        EffectivePermissionLevel: "full_access" | "can_edit" | "can_edit_content" | "can_comment" | "can_view" | "none";
        EffectivePermissionResponse: {
            actor_id: string | null;
            block_id: string;
            capabilities: components["schemas"]["EffectivePermissionCapabilities"];
            inherited_from_block_id: string | null;
            level: components["schemas"]["EffectivePermissionLevel"];
            restrict_access_boundary_id: string | null;
            workspace_id: string;
        };
        EffectiveSecurityPolicy: {
            active_preset?: components["schemas"]["SecurityPreset"];
            controls?: {
                [key: string]: components["schemas"]["ResolvedSecurityControl"];
            };
            custom_override_count?: number;
            disable_duplicate_to_other_workspaces: boolean;
            disable_export: boolean;
            disable_guest_invites: boolean;
            disable_public_page_sharing: boolean;
            enforce_sso: boolean;
            is_remote_session?: boolean;
            local_only_active?: boolean;
            owner_break_glass_enabled: boolean;
            preset_locked_by_host?: boolean;
            preset_source?: components["schemas"]["SecurityPolicySource"];
            sources: {
                disable_duplicate_to_other_workspaces: components["schemas"]["SecurityPolicySource"];
                disable_export: components["schemas"]["SecurityPolicySource"];
                disable_guest_invites: components["schemas"]["SecurityPolicySource"];
                disable_public_page_sharing: components["schemas"]["SecurityPolicySource"];
            };
            teamspace_id: string | null;
            warnings?: components["schemas"]["SecurityExposureWarning"][];
            workspace_id: string;
        };
        /** @enum {string} */
        EgressPolicyMode: "ssrf_blocklist" | "domain_allowlist" | "deny_all";
        EmojiShortcode: string;
        EnableDependenciesRequest: {
            actor_id?: string | null;
            /** @default Blocked by */
            blocked_by_property_name: string;
            /** @default Blocking */
            blocking_property_name: string;
            date_property_id?: string | null;
            /** @default true */
            enabled: boolean;
            shift_mode?: components["schemas"]["DependencyShiftMode"];
            workspace_id: string;
        };
        EnableSubItemsRequest: {
            actor_id?: string | null;
            /** @default true */
            enabled: boolean;
            /** @default Parent item */
            parent_property_name: string;
            /** @default Sub-item */
            sub_item_property_name: string;
            workspace_id: string;
        };
        ExecuteButtonBlockRequest: {
            actions: components["schemas"]["ButtonAction"][];
            actor_id?: string | null;
            page_id: string;
            workspace_id: string;
        };
        ExecuteButtonPropertyRequest: {
            actor_id?: string | null;
            workspace_id: string;
        };
        ExportMirrorRequest: {
            out_dir?: string;
            workspace_id: string;
        };
        ExportMirrorResult: {
            atomic_swap: boolean;
            attachments_exported: number;
            databases_exported: number;
            /** Format: date-time */
            exported_at: string;
            files_written: number;
            manifest_path: string;
            out_dir: string;
            pages_exported: number;
            rows_exported: number;
            workspace_id: string;
        };
        FileMediaValueItem: {
            blob_id?: string;
            byte_size?: number;
            id?: string;
            /** @enum {string} */
            kind: "blob" | "external" | "folder";
            mime_type?: string;
            name: string;
            url?: string;
        };
        FilterCondition: {
            operator: components["schemas"]["FilterOperator"];
            property_id: string;
            value?: unknown;
        };
        /** @enum {string} */
        FilterOperator: "is_empty" | "is_not_empty" | "equals" | "does_not_equal" | "contains" | "does_not_contain" | "starts_with" | "ends_with" | "greater_than" | "less_than" | "greater_than_or_equal_to" | "less_than_or_equal_to" | "status_group_equals" | "status_group_does_not_equal" | "before" | "after" | "on_or_before" | "on_or_after" | "today" | "tomorrow" | "yesterday" | "past_week" | "past_month" | "past_year" | "next_week" | "next_month" | "next_year" | "this_week" | "this_month" | "this_year" | "relative";
        FormQuestion: {
            /** @default  */
            help_text: string;
            /** @default false */
            hidden: boolean;
            id: string;
            label: string;
            /** @default 0 */
            order: number;
            property_id: string;
            /** @default false */
            required: boolean;
        };
        FormSubmitRequest: {
            answers: {
                [key: string]: unknown;
            };
            /** Format: email */
            submitter_email?: string;
            submitter_name?: string;
        };
        FormSubmitResponse: {
            collection_id: string;
            confirmation_message: string;
            row_id: string;
            /** @enum {boolean} */
            submitted: true;
            /** Format: date-time */
            submitted_at: string;
            title: string;
        };
        FormulaPropertyConfig: {
            /** @default  */
            expression: string;
            return_type?: components["schemas"]["FormulaReturnType"];
        };
        /** @enum {string} */
        FormulaReturnType: "string" | "number" | "boolean" | "date" | "list" | "page" | "person" | "rich_text" | "empty" | "unknown";
        FormViewConfig: {
            /** @default true */
            accept_responses: boolean;
            /** @default Thanks! Your response has been recorded. */
            confirmation_message: string;
            /** @default  */
            description: string;
            /** @default false */
            is_public: boolean;
            /** @default [] */
            questions: components["schemas"]["FormQuestion"][];
            share_slug?: string;
            /** @default Untitled Form */
            title: string;
        };
        /** @enum {string} */
        GDriveAuthMode: "byo_oauth" | "rclone_s3_bridge";
        GDriveConfigResponse: {
            api_base_url: string | null;
            backup_target_path: string;
            configured: boolean;
            dr_remote_id: string | null;
            encrypt_with_crypt: boolean;
            folder_id: string;
            has_secrets: boolean;
            last_test: components["schemas"]["GDriveTestResult"];
            mode: components["schemas"]["GDriveAuthMode"];
            oauth_client_id: string | null;
            oauth_token_url: string | null;
            obsidian_mirror_enabled: boolean;
            obsidian_mirror_path: string;
            rclone_remote_name: string;
            rclone_s3_bucket: string;
            rclone_s3_endpoint: string | null;
            secret_keys_configured: string[];
            snippets: components["schemas"]["GDriveGeneratedSnippets"];
            tier2_enabled: boolean;
            tier3_rclone_enabled: boolean;
            /** Format: date-time */
            updated_at: string | null;
            upload_base_url: string | null;
            zero_casa_attestation: string;
        };
        GDriveConfigSecretsInput: {
            access_token?: string;
            client_secret?: string;
            crypt_password?: string;
            rclone_s3_access_key_id?: string;
            rclone_s3_secret_access_key?: string;
            refresh_token?: string;
        };
        GDriveGeneratedSnippets: {
            backup_and_mirror_command: string;
            env_snippet_redacted: string;
            rclone_crypt_config_redacted: string;
            rclone_serve_s3_command: string;
            storage_migrate_command: string;
        };
        GDriveQuotaInfo: {
            free_bytes: number | null;
            limit_bytes: number | null;
            usage_bytes: number | null;
            usage_in_drive_bytes: number | null;
            usage_in_drive_trash_bytes: number | null;
            used_percent: number | null;
        } | null;
        GDriveTestResult: {
            account_email: string | null;
            /** Format: date-time */
            checked_at: string;
            detail: string;
            folder_id: string | null;
            folder_name: string | null;
            folder_writable: boolean | null;
            latency_ms: number;
            mode: components["schemas"]["GDriveAuthMode"];
            ok: boolean;
            quota: components["schemas"]["GDriveQuotaInfo"];
            /** @enum {boolean} */
            zero_casa_verified: true;
        } | null;
        /** @enum {string} */
        GeneralAccessMode: "private" | "workspace" | "public_link";
        GoogleOidcSignInRequest: {
            /** Format: uri */
            callback_url?: string;
            /** Format: uri */
            error_callback_url?: string;
        };
        /** @enum {string} */
        GraphDirection: "both" | "incoming" | "outgoing";
        GraphEdge: {
            id: string;
            kind: components["schemas"]["LinkKind"];
            source: string;
            source_inner_block_id: string | null;
            target: string;
        };
        GraphNode: {
            icon_cover: components["schemas"]["IconCover"];
            id: string;
            in_degree: number;
            out_degree: number;
            parent_id: string | null;
            snippet: string;
            teamspace_id: string | null;
            title: string;
            type: components["schemas"]["BlockType"];
            /** Format: date-time */
            updated_at: string;
        };
        /** @enum {string} */
        GraphNodeType: "page" | "database" | "row";
        GraphQuery: {
            actor_id?: string | null;
            center_id?: string | null;
            /** @default 1 */
            depth: number;
            direction?: components["schemas"]["GraphDirection"];
            edge_kinds?: components["schemas"]["LinkKind"][];
            /** @default true */
            include_orphans: boolean;
            node_types?: components["schemas"]["GraphNodeType"][];
            search?: string;
            teamspace_id?: string | null;
            workspace_id: string;
        };
        GraphResponse: {
            center_id: string | null;
            depth: number | null;
            edges: components["schemas"]["GraphEdge"][];
            nodes: components["schemas"]["GraphNode"][];
            /** @enum {string} */
            object: "graph";
            stats: components["schemas"]["GraphStats"];
            workspace_id: string;
        };
        GraphStats: {
            orphan_count: number;
            query_ms: number;
            total_edges: number;
            total_nodes: number;
        };
        GuestInvite: {
            accepted_by_user_id: string | null;
            block_id: string;
            /** Format: date-time */
            created_at: string;
            /** Format: email */
            email: string;
            /** Format: date-time */
            expires_at: string | null;
            id: string;
            invited_by: string | null;
            permission_level: components["schemas"]["PermissionLevel"];
            status: components["schemas"]["GuestInviteStatus"];
            token: string;
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        GuestInviteListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["GuestInvite"][];
        };
        /** @enum {string} */
        GuestInviteStatus: "pending" | "accepted" | "revoked" | "expired";
        HealthResponse: {
            checks: {
                postgres: components["schemas"]["ServiceStatus"];
                storage: components["schemas"]["ServiceStatus"];
                valkey: components["schemas"]["ServiceStatus"];
            };
            /** @enum {string} */
            service: "yesson-server";
            /** @enum {string} */
            status: "ok" | "degraded";
            /** Format: date-time */
            timestamp: string;
            uptime_seconds: number;
            version: string;
        };
        /** @enum {string} */
        HostAdminAuthMethod: "host_token" | "local_ipc";
        /** @enum {string} */
        HostBackupKind: "full" | "pre_upgrade" | "bootstrap_metadata";
        HostBackupListResponse: {
            backup_root: string;
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["HostBackupSnapshotSummary"][];
        };
        HostBackupSnapshotSummary: {
            app_version: string;
            blobs_included: boolean;
            /** Format: date-time */
            created_at: string;
            database_included: boolean;
            id: string;
            kind: components["schemas"]["HostBackupKind"];
            label: string | null;
            manifest_sha256: string;
            size_bytes: number;
            table_counts?: {
                [key: string]: number;
            };
            verified: boolean;
        };
        /** @enum {string} */
        HostDiagnosticSeverity: "pass" | "warn" | "fail";
        HostDiskUsage: {
            available_percent: number | null;
            exists: boolean;
            free_bytes: number | null;
            path: string;
            total_bytes: number | null;
        };
        HostDrConfigResponse: {
            rclone_binary_available: boolean;
            rclone_version: string | null;
            recent_drills: components["schemas"]["HostRestoreDrillReport"][];
            remotes: components["schemas"]["RcloneRemoteSummary"][];
            schedule: components["schemas"]["HostDrScheduleConfig"];
        };
        HostDrScheduleConfig: {
            /** @default true */
            include_blobs: boolean;
            /** @default 0 2 * * * */
            nightly_backup_cron: string;
            /** @default true */
            nightly_backup_enabled: boolean;
            /** @default 30 2 * * * */
            obsidian_mirror_cron: string;
            /** @default false */
            obsidian_mirror_enabled: boolean;
            /** @default null */
            obsidian_mirror_out_dir: string | null;
            /** @default null */
            obsidian_mirror_workspace_id: string | null;
            /** @default null */
            rclone_remote_id: string | null;
            /** @default false */
            rclone_sync_enabled: boolean;
            /** @default 30 */
            retention_days: number;
            /** Format: date-time */
            updated_at?: string | null;
        };
        HostEngineStatus: {
            /** @enum {string} */
            dialect: "postgresql";
            local_engine: components["schemas"]["LocalDatabaseEngine"];
            postgres_status: components["schemas"]["ServiceStatus"];
            postgres_version: string | null;
            storage_status: components["schemas"]["ServiceStatus"];
            valkey_status: components["schemas"]["ServiceStatus"];
        };
        /** @enum {string} */
        HostingDeploymentMode: "offline_local_only" | "local_lan" | "nas_server" | "cloud_vps" | "bootstrap";
        HostModeSwitchExecuteRequest: {
            backup_id: string;
            migration_job_id?: string;
            source_mode: components["schemas"]["HostSwitchMode"];
            target_mode: components["schemas"]["HostSwitchMode"];
            /** Format: uri */
            target_origin?: string;
        };
        HostModeSwitchExecuteResponse: {
            next_actions: string[];
            /** @enum {string} */
            post_switch_health_url: "/health";
            rollback_backup_id: string;
            source_mode: components["schemas"]["HostSwitchMode"];
            /** Format: date-time */
            switched_at: string;
            target_mode: components["schemas"]["HostSwitchMode"];
            target_origin: string;
            verified_backup_id: string;
            verified_blob_count: number;
            verified_manifest_sha256: string;
        };
        HostModeSwitchPlanRequest: {
            /** @default true */
            create_verified_snapshot: boolean;
            existing_backup_id?: string;
            /** @default true */
            include_blobs: boolean;
            migration_job_id?: string;
            source_mode: components["schemas"]["HostSwitchMode"];
            target_mode: components["schemas"]["HostSwitchMode"];
            /** Format: uri */
            target_origin?: string;
            target_storage_driver?: components["schemas"]["StorageDriver"];
            target_storage_uri?: string;
        };
        HostModeSwitchPlanResponse: {
            block_reason: string | null;
            /** Format: date-time */
            created_at: string;
            env_template_redacted: string;
            migration_job_id: string | null;
            migration_verified: boolean | null;
            plan_id: string;
            ready_to_execute: boolean;
            security_changes: string[];
            source_mode: components["schemas"]["HostSwitchMode"];
            steps: components["schemas"]["HostModeSwitchStep"][];
            target_mode: components["schemas"]["HostSwitchMode"];
            target_origin: string;
            target_storage_driver: components["schemas"]["StorageDriver"];
            target_storage_uri_redacted: string | null;
            transfer_snapshot: components["schemas"]["HostBackupSnapshotSummary"];
        };
        HostModeSwitchStep: {
            command?: string;
            detail: string;
            id: string;
            /** @enum {string} */
            status: "completed" | "ready" | "action_required" | "blocked";
            title: string;
        };
        HostNetworkDiagnosticCheck: {
            detail: string;
            id: string;
            remediation?: string;
            status: components["schemas"]["HostDiagnosticSeverity"];
            title: string;
        };
        HostNetworkDiagnosticsResponse: {
            auth_base_url: string;
            bind_host: string;
            bind_port: number;
            checks: components["schemas"]["HostNetworkDiagnosticCheck"][];
            is_loopback_bind: boolean;
            is_wildcard_bind: boolean;
            lan_addresses: components["schemas"]["HostNetworkInterfaceAddress"][];
            local_only_active: boolean;
            pwa_and_webauthn_ready: boolean;
            require_auth: boolean;
            supported_lan_tls_paths: components["schemas"]["LanTlsPath"][];
            /** Format: date-time */
            timestamp: string;
            tls_status: components["schemas"]["LanTlsStatus"];
            trust_proxy_configured: boolean;
            usercontent_origin: string | null;
        };
        HostNetworkInterfaceAddress: {
            address: string;
            cidr: string | null;
            /** @enum {string} */
            family: "IPv4" | "IPv6";
            interface_name: string;
        };
        HostRestoreDrillListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["HostRestoreDrillReport"][];
        };
        HostRestoreDrillReport: {
            /** Format: date-time */
            completed_at: string;
            duration_ms: number;
            errors: string[];
            gates: components["schemas"]["RestoreDrillGateResult"][];
            id: string;
            snapshot_id: string;
            /** Format: date-time */
            started_at: string;
            /** @enum {string} */
            status: "pass" | "fail";
            summary: string;
            verified_blobs: number;
        };
        HostServerInfo: {
            active_security_preset: components["schemas"]["SecurityPreset"];
            api_version: string;
            auth_base_url: string;
            backup_root: string;
            blob_dir: string;
            data_dir: string;
            host: string;
            local_only_active: boolean;
            node_version: string;
            pid: number;
            port: number;
            require_auth: boolean;
            /** @enum {string} */
            storage_driver: "local-fs" | "s3" | "gdrive";
            uptime_seconds: number;
            version: string;
        };
        HostStatusResponse: {
            bootstrap_mode: boolean;
            disk: components["schemas"]["HostDiskUsage"];
            engine: components["schemas"]["HostEngineStatus"];
            mode: components["schemas"]["HostingDeploymentMode"];
            server: components["schemas"]["HostServerInfo"];
            /** Format: date-time */
            timestamp: string;
            trust_boundary: components["schemas"]["HostTrustBoundaryPosture"];
        };
        HostStorageActiveConfig: {
            cutover_from_job_id: string | null;
            driver: components["schemas"]["StorageDriver"];
            env_snippet_redacted: string;
            has_secrets: boolean;
            redacted_uri: string;
            /** Format: date-time */
            updated_at: string | null;
        };
        /** @enum {string} */
        HostSwitchMode: "offline_local_only" | "local_lan" | "nas_server" | "cloud_vps";
        HostTrustBoundaryPosture: {
            auth_method: components["schemas"]["HostAdminAuthMethod"];
            loopback_ipc_enabled: boolean;
            loopback_only_enforced: boolean;
            token_configured: boolean;
            /** @enum {boolean} */
            workspace_cookies_accepted: false;
        };
        HostUpdatesCheckResponse: {
            /** Format: date-time */
            checked_at: string;
            current_version: string;
            error: string | null;
            latest_tag: string | null;
            latest_version: string | null;
            outbound_disabled_reason: string | null;
            /** Format: date-time */
            published_at: string | null;
            release_notes: string | null;
            release_url: string | null;
            status: components["schemas"]["HostUpdatesCheckStatus"];
            update_available: boolean;
        };
        /** @enum {string} */
        HostUpdatesCheckStatus: "up_to_date" | "update_available" | "disabled_local_only" | "unavailable";
        /** @enum {string} */
        HostUpgradePhase: "idle" | "backup_created" | "applying" | "verified" | "rolled_back" | "failed";
        HostUpgradeStatusResponse: {
            current_version: string;
            error_message: string | null;
            last_health_check_ok: boolean | null;
            /** Format: date-time */
            last_updated_at: string | null;
            phase: components["schemas"]["HostUpgradePhase"];
            pre_upgrade_backup_id: string | null;
            rollback_available: boolean;
            target_version: string | null;
        };
        IconCover: {
            cover?: {
                position?: number;
                /** @enum {string} */
                type: "color" | "gradient" | "gallery" | "url";
                value: string;
            } | null;
            icon?: {
                color?: string;
                /** @enum {string} */
                type: "emoji" | "lucide" | "url";
                value: string;
            } | null;
        } & {
            [key: string]: unknown;
        };
        /** @enum {string} */
        ImportEntityType: "page" | "database" | "collection" | "row" | "block" | "property" | "file" | "comment_thread" | "comment_message" | "synced_group" | "user";
        ImportJob: {
            /** Format: date-time */
            completed_at: string | null;
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            error_message: string | null;
            id: string;
            parity_report: components["schemas"]["ParityReport"] & (Record<string, never> | null);
            phase: components["schemas"]["ImportJobPhase"];
            source: components["schemas"]["ImportSource"];
            /** Format: date-time */
            started_at: string | null;
            stats: components["schemas"]["ImportProgressStats"];
            status: components["schemas"]["ImportJobStatus"];
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        ImportJobListResponse: {
            items: components["schemas"]["ImportJob"][];
        };
        /** @enum {string} */
        ImportJobPhase: "discover" | "pass1_pages" | "pass1_databases" | "pass1_rows" | "pass1_blocks" | "pass2_links" | "pass2_relations" | "pass2_formulas" | "pass2_comments" | "verify_parity" | "done";
        /** @enum {string} */
        ImportJobStatus: "pending" | "running" | "paused" | "completed" | "failed" | "cancelled";
        ImportProgressStats: {
            blocks_imported: number;
            comments_imported: number;
            databases_imported: number;
            discovered_databases: number;
            discovered_pages: number;
            files_rehosted: number;
            formulas_checked: number;
            formulas_matched: number;
            links_resolved: number;
            pages_imported: number;
            percent: number;
            rate_limit_retries: number;
            relations_resolved: number;
            rollups_resolved: number;
            rows_imported: number;
            skipped_ai_blocks: number;
            synced_blocks_resolved: number;
            warnings_count: number;
        };
        /** @enum {string} */
        ImportSource: "notion_api" | "notion_zip" | "markdown_vault" | "html";
        /** @enum {string} */
        InboxFilter: "unread" | "all" | "archived";
        InboxNotification: {
            actor_id: string | null;
            /** Format: date-time */
            archived_at: string | null;
            block_uuid: string | null;
            body: string;
            /** Format: date-time */
            created_at: string;
            id: string;
            is_archived: boolean;
            is_read: boolean;
            kind: components["schemas"]["NotificationKind"];
            page_id: string | null;
            /** Format: date-time */
            read_at: string | null;
            reminder_id: string | null;
            title: string;
            user_id: string;
            workspace_id: string;
        };
        InboxNotificationListResponse: {
            items: components["schemas"]["InboxNotification"][];
            unread_count: number;
        };
        InitialPropertyInput: {
            config?: {
                [key: string]: unknown;
            };
            id?: string;
            is_visible?: boolean;
            name: string;
            type: components["schemas"]["PropertyType"];
        };
        InsertBlocksAction: {
            blocks: components["schemas"]["ButtonInsertBlockItem"][];
            /**
             * @default below
             * @enum {string}
             */
            position: "below" | "above";
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            type: "insert_blocks";
        };
        InstallSystemTemplateRequest: {
            actor_id?: string | null;
            parent_id?: string | null;
            teamspace_id?: string | null;
            template_id: components["schemas"]["SystemTemplateId"];
            workspace_id: string;
        };
        InstallSystemTemplateResponse: {
            created_collection_ids: string[];
            created_page_ids: string[];
            root_page_id: string;
            root_title: string;
            tasks_collection_ids: string[];
            template_id: components["schemas"]["SystemTemplateId"];
        };
        InstanceBootstrapRequest: {
            bootstrap_token?: string;
            /** Format: email */
            email: string;
            name: string;
            password: string;
            /** @default My Workspace */
            workspace_name: string;
            workspace_slug?: string;
        };
        InstanceBootstrapResponse: {
            member: components["schemas"]["WorkspaceMember"];
            session: components["schemas"]["AuthSessionInfo"];
            token?: string;
            user: components["schemas"]["User"];
            workspace: components["schemas"]["Workspace"];
        };
        InstanceSecurityConfigFile: {
            controls?: components["schemas"]["SecurityControlOverrides"];
            host?: string;
            local_only?: boolean;
            network?: components["schemas"]["InstanceSecurityNetworkPolicy"];
            preset?: components["schemas"]["SecurityPreset"];
            rate_limits?: components["schemas"]["InstanceSecurityRateLimitsPolicy"];
            /** @enum {number} */
            version?: 1;
        };
        InstanceSecurityConfigSnapshot: {
            active_preset: components["schemas"]["SecurityPreset"];
            controls: {
                [key: string]: components["schemas"]["ResolvedSecurityControl"];
            };
            custom_override_count: number;
            host_bound_loopback: boolean;
            instance_config_overrides: components["schemas"]["SecurityControlOverrides"];
            instance_env_overrides: components["schemas"]["SecurityControlOverrides"];
            is_remote_session: boolean;
            local_only_active: boolean;
            preset_locked_by_env: boolean;
            preset_locked_by_file: boolean;
            preset_source: components["schemas"]["SecurityPolicySource"];
            warnings: components["schemas"]["SecurityExposureWarning"][];
        };
        InstanceSecurityNetworkPolicy: {
            /** Format: uri */
            auth_base_url?: string;
            cors_allowed_origins?: components["schemas"]["PolicyOrigin"][];
            csrf_double_submit_required?: boolean;
            egress_allowed_domains?: components["schemas"]["PolicyDomainPattern"][];
            egress_denied_domains?: components["schemas"]["PolicyDomainPattern"][];
            host?: string;
            hsts_max_age_seconds?: number;
            ip_allowlist?: components["schemas"]["PolicyCidr"][];
            ip_denylist?: components["schemas"]["PolicyCidr"][];
            trust_proxy?: components["schemas"]["PolicyTrustProxy"];
            usercontent_origin?: components["schemas"]["PolicyOrigin"];
        };
        InstanceSecurityRateLimitsPolicy: {
            auth_per_minute?: number;
            internal_api_per_minute?: number;
            public_api_per_minute?: number;
            public_forms_per_minute?: number;
            search_per_minute?: number;
            uploads_per_minute?: number;
            ws_upgrade_per_minute?: number;
        };
        IntegrationApp: {
            active_grants?: components["schemas"]["OAuthGrant"][];
            active_tokens?: components["schemas"]["IntegrationTokenSummary"][];
            bot_user_id: string;
            capabilities: components["schemas"]["IntegrationCapabilities"];
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            description: string;
            icon_url: string | null;
            id: string;
            is_active: boolean;
            kind: components["schemas"]["IntegrationKind"];
            name: string;
            oauth_client?: components["schemas"]["OAuthClientSummary"];
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        IntegrationCapabilities: {
            /** @default false */
            insert_comments: boolean;
            /** @default true */
            insert_content: boolean;
            /** @default false */
            read_comments: boolean;
            /** @default true */
            read_content: boolean;
            /** @default true */
            read_retrieval: boolean;
            read_user_info?: components["schemas"]["UserInfoCapability"];
            /** @default true */
            update_content: boolean;
        };
        /** @enum {string} */
        IntegrationKind: "internal" | "public_oauth";
        IntegrationListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["IntegrationApp"][];
        };
        IntegrationTokenSummary: {
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            expires_at: string | null;
            id: string;
            /** Format: date-time */
            last_used_at: string | null;
            /** Format: date-time */
            revoked_at: string | null;
            scopes: string[];
            token_prefix: string;
            /** @enum {string} */
            token_type: "internal_secret" | "oauth_access" | "oauth_refresh";
        };
        InviteWorkspaceMemberRequest: {
            /** Format: email */
            email: string;
            role?: components["schemas"]["WorkspaceRole"];
            workspace_id: string;
        };
        /** @enum {string} */
        LanTlsPath: "caddy_local_ca" | "custom_tls_cert" | "tailscale_wireguard";
        /** @enum {string} */
        LanTlsStatus: "https_verified" | "loopback_secure_origin" | "insecure_lan_http" | "unconfigured";
        Link: {
            /** Format: date-time */
            created_at: string;
            id: string;
            kind: components["schemas"]["LinkKind"];
            source_block_id: string;
            source_inner_block_id: string | null;
            target_block_id: string;
            workspace_id: string;
        };
        /** @enum {string} */
        LinkKind: "wikilink" | "mention" | "relation" | "synced_block" | "embed";
        ListCommentThreadsResponse: {
            items: components["schemas"]["CommentThread"][];
            open_count: number;
            resolved_count: number;
        };
        ListSessionsResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["SessionSummary"][];
        };
        /** @enum {string} */
        LocalDatabaseEngine: "postgres_17_sidecar" | "external_postgres";
        MarkdownVaultFileInput: {
            content_base64: string;
            path: string;
        };
        MetaResponse: {
            api_version: string;
            capabilities: {
                jobs: boolean;
                memory_limit_mb: number;
                openapi: boolean;
                pdf_export: boolean;
                pdf_export_reason?: string | null;
                realtime: boolean;
                valkey: boolean;
            };
            /** @enum {string} */
            name: "Yesson";
            node_version: string;
            /** @enum {string} */
            storage_driver: "local-fs" | "s3" | "gdrive";
            version: string;
        };
        /** @enum {string} */
        MfaEnforcement: "optional" | "admins" | "all";
        MfaStatusResponse: {
            mfa_enrolled: boolean;
            passkey_count: number;
            recovery_codes_remaining: number;
            session_mfa_verified: boolean;
            /** Format: date-time */
            session_mfa_verified_at: string | null;
            totp_enabled: boolean;
            totp_pending: boolean;
        };
        MoveBlockRequest: {
            actor_id?: string | null;
            after_block_id?: string | null;
            before_block_id?: string | null;
            parent_id: string | null;
            teamspace_id?: string | null;
            workspace_id: string;
        };
        MyTaskItem: {
            assignee_ids: string[];
            assignee_property_id: string;
            collection_icon: string | null;
            collection_id: string;
            collection_title: string;
            due_date: string | null;
            due_date_property_id: string | null;
            is_overdue: boolean;
            row_id: string;
            status_color: components["schemas"]["PropertyOptionColor"] & (string | null);
            status_group: components["schemas"]["StatusGroupKey"] & (string | null);
            status_name: string | null;
            status_option_id: string | null;
            status_property_id: string;
            title: string;
            /** Format: date-time */
            updated_at: string;
        };
        MyTasksResponse: {
            connected_databases: components["schemas"]["ConnectedTaskDatabase"][];
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["MyTaskItem"][];
            total: number;
        };
        /** @enum {string} */
        NotificationKind: "reminder" | "mention" | "comment_reply" | "suggestion" | "page_update" | "verification_expired" | "automation";
        NotificationPreferences: {
            comments: boolean;
            desktop_enabled: boolean;
            digest_cadence: components["schemas"]["DigestCadence"];
            mentions: boolean;
            page_updates: boolean;
            reminders: boolean;
            /** Format: date-time */
            updated_at: string | null;
            user_id: string;
            workspace_id: string;
        };
        NotionAnnotations: {
            /** @default false */
            bold: boolean;
            /** @default false */
            code: boolean;
            color?: components["schemas"]["NotionColor"];
            /** @default false */
            italic: boolean;
            /** @default false */
            strikethrough: boolean;
            /** @default false */
            underline: boolean;
        };
        NotionAppendBlockChildrenRequest: {
            after?: string;
            children: {
                [key: string]: unknown;
            }[];
        };
        NotionBlock: {
            archived?: boolean;
            created_by: components["schemas"]["NotionPartialUser"];
            created_time: string;
            has_children: boolean;
            id: string;
            in_trash: boolean;
            last_edited_by: components["schemas"]["NotionPartialUser"];
            last_edited_time: string;
            /** @enum {string} */
            object: "block";
            parent: components["schemas"]["NotionParent"];
            type: string;
        } & {
            [key: string]: unknown;
        };
        /**
         * @default default
         * @enum {string}
         */
        NotionColor: "default" | "gray" | "brown" | "orange" | "yellow" | "green" | "blue" | "purple" | "pink" | "red" | "gray_background" | "brown_background" | "orange_background" | "yellow_background" | "green_background" | "blue_background" | "purple_background" | "pink_background" | "red_background";
        NotionComment: {
            created_by: components["schemas"]["NotionPartialUser"];
            created_time: string;
            discussion_id: string;
            id: string;
            last_edited_time: string;
            /** @enum {string} */
            object: "comment";
            parent: components["schemas"]["NotionParent"];
            rich_text: components["schemas"]["NotionRichText"][];
        };
        NotionCover: {
            external: {
                url: string;
            };
            /** @enum {string} */
            type: "external";
        } | {
            file: {
                expiry_time?: string;
                url: string;
            };
            /** @enum {string} */
            type: "file";
        } | null;
        NotionCreateCommentRequest: {
            discussion_id?: string;
            parent?: {
                page_id: string;
                /** @enum {string} */
                type?: "page_id";
            };
            rich_text: components["schemas"]["NotionRichTextInput"][];
        };
        NotionCreateDatabaseRequest: {
            cover?: components["schemas"]["NotionCover"];
            description?: components["schemas"]["NotionRichTextInput"][];
            icon?: components["schemas"]["NotionIcon"];
            initial_data_source?: {
                properties?: {
                    [key: string]: {
                        [key: string]: unknown;
                    };
                };
            };
            /** @default false */
            is_inline: boolean;
            parent: {
                page_id: string;
                /** @enum {string} */
                type?: "page_id";
            } | {
                /** @enum {string} */
                type?: "workspace";
                /** @enum {boolean} */
                workspace: true;
            };
            /** @default {} */
            properties: {
                [key: string]: {
                    [key: string]: unknown;
                };
            };
            /** @default [] */
            title: components["schemas"]["NotionRichTextInput"][];
        };
        NotionCreatePageRequest: {
            children?: {
                [key: string]: unknown;
            }[];
            cover?: components["schemas"]["NotionCover"];
            icon?: components["schemas"]["NotionIcon"];
            parent: {
                page_id: string;
                /** @enum {string} */
                type?: "page_id";
            } | {
                database_id: string;
                /** @enum {string} */
                type?: "database_id";
            } | {
                data_source_id: string;
                /** @enum {string} */
                type?: "data_source_id";
            } | {
                /** @enum {string} */
                type?: "workspace";
                /** @enum {boolean} */
                workspace: true;
            };
            /** @default {} */
            properties: {
                [key: string]: unknown;
            };
        };
        NotionDatabase: {
            archived?: boolean;
            cover: components["schemas"]["NotionCover"];
            created_by: components["schemas"]["NotionPartialUser"];
            created_time: string;
            data_sources?: {
                id: string;
                name: string;
            }[];
            description: components["schemas"]["NotionRichText"][];
            icon: components["schemas"]["NotionIcon"];
            id: string;
            in_trash: boolean;
            is_inline: boolean;
            last_edited_by: components["schemas"]["NotionPartialUser"];
            last_edited_time: string;
            /** @enum {string} */
            object: "database";
            parent: components["schemas"]["NotionParent"];
            properties: {
                [key: string]: unknown;
            };
            public_url?: string | null;
            title: components["schemas"]["NotionRichText"][];
            url: string;
        };
        NotionDataSource: {
            archived?: boolean;
            created_by: components["schemas"]["NotionPartialUser"];
            created_time: string;
            database_parent?: components["schemas"]["NotionParent"];
            description: components["schemas"]["NotionRichText"][];
            icon: components["schemas"]["NotionIcon"];
            id: string;
            in_trash: boolean;
            last_edited_by: components["schemas"]["NotionPartialUser"];
            last_edited_time: string;
            /** @enum {string} */
            object: "data_source";
            parent: components["schemas"]["NotionParent"];
            properties: {
                [key: string]: unknown;
            };
            title: components["schemas"]["NotionRichText"][];
            url: string;
        };
        NotionDateObject: {
            end?: string | null;
            start: string;
            time_zone?: string | null;
        };
        /** @enum {string} */
        NotionErrorCode: "invalid_json" | "invalid_request_url" | "invalid_request" | "validation_error" | "missing_version" | "unauthorized" | "restricted_resource" | "object_not_found" | "conflict_error" | "rate_limited" | "internal_server_error" | "bad_gateway" | "service_unavailable" | "gateway_timeout" | "database_connection_unavailable";
        NotionErrorEnvelope: {
            code: components["schemas"]["NotionErrorCode"];
            message: string;
            /** @enum {string} */
            object: "error";
            request_id?: string;
            status: number;
        };
        NotionIcon: {
            emoji: string;
            /** @enum {string} */
            type: "emoji";
        } | {
            external: {
                url: string;
            };
            /** @enum {string} */
            type: "external";
        } | {
            file: {
                expiry_time?: string;
                url: string;
            };
            /** @enum {string} */
            type: "file";
        } | null;
        NotionListResponse: {
            has_more: boolean;
            next_cursor: string | null;
            /** @enum {string} */
            object: "list";
            request_id?: string;
            results: unknown[];
            type: string;
        } & {
            [key: string]: unknown;
        };
        NotionMention: {
            /** @enum {string} */
            type: "user";
            user: {
                [key: string]: unknown;
            };
        } | {
            page: {
                id: string;
            };
            /** @enum {string} */
            type: "page";
        } | {
            database: {
                id: string;
            };
            /** @enum {string} */
            type: "database";
        } | {
            date: components["schemas"]["NotionDateObject"];
            /** @enum {string} */
            type: "date";
        } | {
            link_preview: {
                url: string;
            };
            /** @enum {string} */
            type: "link_preview";
        } | {
            link_mention: {
                [key: string]: unknown;
            };
            /** @enum {string} */
            type: "link_mention";
        } | {
            custom_emoji: {
                [key: string]: unknown;
            };
            /** @enum {string} */
            type: "custom_emoji";
        };
        NotionMovePageRequest: {
            parent: {
                page_id: string;
                /** @enum {string} */
                type?: "page_id";
            } | {
                database_id: string;
                /** @enum {string} */
                type?: "database_id";
            } | {
                data_source_id: string;
                /** @enum {string} */
                type?: "data_source_id";
            } | {
                /** @enum {string} */
                type?: "workspace";
                /** @enum {boolean} */
                workspace: true;
            };
        };
        NotionPage: {
            archived?: boolean;
            cover: components["schemas"]["NotionCover"];
            created_by: components["schemas"]["NotionPartialUser"];
            created_time: string;
            icon: components["schemas"]["NotionIcon"];
            id: string;
            in_trash: boolean;
            is_locked?: boolean;
            last_edited_by: components["schemas"]["NotionPartialUser"];
            last_edited_time: string;
            /** @enum {string} */
            object: "page";
            parent: components["schemas"]["NotionParent"];
            properties: {
                [key: string]: unknown;
            };
            public_url?: string | null;
            url: string;
        };
        NotionParent: {
            page_id: string;
            /** @enum {string} */
            type: "page_id";
        } | {
            database_id: string;
            /** @enum {string} */
            type: "database_id";
        } | {
            data_source_id: string;
            database_id?: string;
            /** @enum {string} */
            type: "data_source_id";
        } | {
            block_id: string;
            /** @enum {string} */
            type: "block_id";
        } | {
            /** @enum {string} */
            type: "workspace";
            /** @enum {boolean} */
            workspace: true;
        };
        NotionPartialUser: {
            id: string;
            /** @enum {string} */
            object: "user";
        };
        NotionQueryDatabaseRequest: {
            archived?: boolean;
            filter?: {
                [key: string]: unknown;
            };
            filter_properties?: string[];
            in_trash?: boolean;
            /** @default 100 */
            page_size: number;
            sorts?: {
                [key: string]: unknown;
            }[];
            start_cursor?: string;
        };
        NotionRichText: {
            annotations: components["schemas"]["NotionAnnotations"];
            equation?: {
                expression: string;
            };
            href: string | null;
            mention?: components["schemas"]["NotionMention"];
            plain_text: string;
            text?: {
                content: string;
                link: {
                    url: string;
                } | null;
            };
            /** @enum {string} */
            type: "text" | "mention" | "equation";
        };
        NotionRichTextInput: {
            annotations?: {
                /** @default false */
                bold: boolean;
                /** @default false */
                code: boolean;
                color?: components["schemas"]["NotionColor"];
                /** @default false */
                italic: boolean;
                /** @default false */
                strikethrough: boolean;
                /** @default false */
                underline: boolean;
            };
            equation?: {
                expression: string;
            };
            href?: string | null;
            mention?: components["schemas"]["NotionMention"];
            plain_text?: string;
            text?: {
                content: string;
                link?: {
                    url: string;
                } | null;
            };
            /** @enum {string} */
            type?: "text" | "mention" | "equation";
        };
        NotionSearchRequest: {
            filter?: {
                /** @enum {string} */
                property: "object";
                /** @enum {string} */
                value: "page" | "database" | "data_source";
            };
            filter_properties?: string[];
            /** @default 100 */
            page_size: number;
            /** @default  */
            query: string;
            sort?: {
                /** @enum {string} */
                direction: "ascending" | "descending";
                /** @enum {string} */
                timestamp: "last_edited_time";
            };
            start_cursor?: string;
        };
        NotionUpdateDatabaseRequest: {
            archived?: boolean;
            cover?: components["schemas"]["NotionCover"];
            description?: components["schemas"]["NotionRichTextInput"][];
            icon?: components["schemas"]["NotionIcon"];
            in_trash?: boolean;
            is_inline?: boolean;
            is_locked?: boolean;
            properties?: {
                [key: string]: {
                    [key: string]: unknown;
                } | null;
            };
            title?: components["schemas"]["NotionRichTextInput"][];
        };
        NotionUpdatePageRequest: {
            archived?: boolean;
            cover?: components["schemas"]["NotionCover"];
            icon?: components["schemas"]["NotionIcon"];
            in_trash?: boolean;
            is_locked?: boolean;
            properties?: {
                [key: string]: unknown;
            };
        };
        NotionUser: {
            avatar_url: string | null;
            bot?: {
                owner: {
                    /** @enum {string} */
                    type: "workspace";
                    /** @enum {boolean} */
                    workspace: true;
                } | {
                    /** @enum {string} */
                    type: "user";
                    user: components["schemas"]["NotionPartialUser"];
                };
                workspace_id?: string;
                workspace_name?: string | null;
            };
            id: string;
            name: string | null;
            /** @enum {string} */
            object: "user";
            person?: {
                email?: string;
            };
            /** @enum {string} */
            type: "person" | "bot";
        };
        /**
         * @default plain
         * @enum {string}
         */
        NumberDisplay: "plain" | "bar" | "ring";
        /**
         * @default number
         * @enum {string}
         */
        NumberFormat: "number" | "number_with_commas" | "percent" | "dollar" | "euro" | "pound" | "yen" | "won" | "vnd" | "currency";
        NumberPropertyConfig: {
            bar_color?: components["schemas"]["PropertyOptionColor"];
            currency_code?: string;
            display?: components["schemas"]["NumberDisplay"];
            divide_by?: number;
            format?: components["schemas"]["NumberFormat"];
            show_number?: boolean;
        };
        OAuthAuthorizationServerMetadata: {
            /** Format: uri */
            authorization_endpoint: string;
            code_challenge_methods_supported: string[];
            default_read_only_scopes?: string[];
            grant_types_supported: string[];
            /** Format: uri */
            issuer: string;
            response_types_supported: string[];
            /** Format: uri */
            revocation_endpoint: string;
            scopes_supported: string[];
            /** Format: uri */
            token_endpoint: string;
            token_endpoint_auth_methods_supported: string[];
        };
        OAuthAuthorizeRequest: {
            actor_id?: string | null;
            client_id: string;
            code_challenge: string;
            /**
             * @default S256
             * @enum {string}
             */
            code_challenge_method: "S256";
            redirect_uri: string;
            /**
             * @default code
             * @enum {string}
             */
            response_type: "code";
            scope?: string;
            /** @default [] */
            selected_page_ids: string[];
            state?: string;
            workspace_id: string;
        };
        OAuthAuthorizeResponse: {
            code: string;
            expires_in: number;
            redirect_uri: string;
            state: string | null;
        };
        OAuthClientSummary: {
            client_id: string;
            client_secret_prefix: string;
            /** Format: date-time */
            created_at: string;
            id: string;
            redirect_uris: string[];
            require_pkce: boolean;
            /** Format: date-time */
            updated_at: string;
        } | null;
        OAuthGrant: {
            authorized_by_user_id: string;
            /** Format: date-time */
            created_at: string;
            id: string;
            integration_app_id: string;
            oauth_client_id: string;
            /** Format: date-time */
            revoked_at: string | null;
            scopes: string[];
            selected_page_ids: string[];
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        OAuthRevokeRequest: {
            client_id?: string;
            client_secret?: string;
            token: string;
        };
        OAuthTokenRequest: {
            client_id?: string;
            client_secret?: string;
            code: string;
            code_verifier: string;
            /** @enum {string} */
            grant_type: "authorization_code";
            redirect_uri: string;
        } | {
            client_id?: string;
            client_secret?: string;
            /** @enum {string} */
            grant_type: "refresh_token";
            refresh_token: string;
        };
        OAuthTokenResponse: {
            access_token: string;
            bot_id: string;
            duplicated_template_id: string | null;
            expires_in: number;
            owner: {
                /** @enum {string} */
                type: "user";
                user: {
                    avatar_url: string | null;
                    id: string;
                    name: string | null;
                    /** @enum {string} */
                    object: "user";
                    person: {
                        email?: string;
                    };
                    /** @enum {string} */
                    type: "person";
                };
            };
            refresh_token: string;
            request_id: string;
            /** @enum {string} */
            token_type: "bearer";
            workspace_icon: string | null;
            workspace_id: string;
            workspace_name: string;
        };
        OEmbedMetadata: {
            author_name?: string | null;
            author_url?: string | null;
            embed_url?: string | null;
            height?: number | null;
            html?: string | null;
            provider_name?: string | null;
            provider_url?: string | null;
            thumbnail_url?: string | null;
            title?: string | null;
            /** @default rich */
            type: string;
            /** @default 1.0 */
            version: string;
            width?: number | null;
        };
        OpenPageAction: {
            page_id?: string | null;
            /**
             * @default side
             * @enum {string}
             */
            peek: "side" | "center" | "full";
            /**
             * @default new_page
             * @enum {string}
             */
            target: "specific" | "new_page";
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            type: "open_page";
        };
        /** @enum {string} */
        PageActivityCategory: "edit" | "comment" | "suggestion" | "permission";
        PageActivityItem: {
            actor_id: string | null;
            category: components["schemas"]["PageActivityCategory"];
            /** Format: date-time */
            created_at: string;
            event_type: string;
            id: string;
            metadata: {
                [key: string]: unknown;
            };
            page_id: string;
            summary: string;
            workspace_id: string;
        };
        PageAnalyticsEditor: {
            /** Format: date-time */
            at: string;
            avatar_url?: string | null;
            name: string;
            user_id: string | null;
        } | null;
        PageAnalyticsResponse: {
            block_id: string;
            created_by?: components["schemas"]["PageAnalyticsEditor"];
            daily: components["schemas"]["PageViewDailyPoint"][];
            days: number;
            /** Format: date-time */
            last_edited_at: string | null;
            last_edited_by?: components["schemas"]["PageAnalyticsEditor"];
            total_edits: number;
            total_views: number;
            unique_viewers: number;
            viewer_history_allowed?: boolean;
            viewers?: components["schemas"]["PageAnalyticsViewer"][];
            workspace_id: string;
        };
        PageAnalyticsViewer: {
            avatar_url?: string | null;
            /** Format: date-time */
            last_viewed_at: string;
            name: string;
            user_id: string;
            view_count: number;
        };
        PageConnection: {
            bot_user_id: string;
            /** Format: date-time */
            connected_at: string;
            icon_url: string | null;
            integration_app_id: string;
            kind: components["schemas"]["IntegrationKind"];
            level: components["schemas"]["PermissionLevel"];
            name: string;
            permission_rule_id: string;
        };
        PageConnectionsListResponse: {
            /** @enum {string} */
            object: "list";
            page_id: string;
            results: components["schemas"]["PageConnection"][];
        };
        PageFollowStatus: {
            follower_count: number;
            following: boolean;
            page_id: string;
            user_id: string;
            workspace_id: string;
        };
        /** @default null */
        PageLayoutConfig: {
            /** @default [] */
            pinned_property_ids: string[];
            /** @default [] */
            sections: components["schemas"]["PageLayoutSection"][];
            /** @default [] */
            side_panel_modules: components["schemas"]["PageLayoutSidePanelModule"][];
            /** @default false */
            use_tabs: boolean;
        } | null;
        PageLayoutSection: {
            /** @default false */
            collapsed_by_default: boolean;
            id: string;
            property_ids: string[];
            title: string;
        };
        PageLayoutSidePanelModule: {
            /** @default true */
            enabled: boolean;
            id: string;
            relation_property_id?: string | null;
            target_collection_id?: string | null;
            title: string;
            /** @enum {string} */
            type: "backlinks" | "comments" | "related_db_view";
        };
        PageSettings: {
            /** @enum {string} */
            backlinks_mode?: "expanded" | "popover" | "off";
            /** @enum {string} */
            font?: "default" | "serif" | "mono";
            full_width?: boolean;
            /** @enum {string} */
            inline_comments_mode?: "expanded" | "minimal" | "off";
            is_favorite?: boolean;
            show_backlinks?: boolean;
            show_page_discussions?: boolean;
            show_toc?: boolean;
            small_text?: boolean;
        } & {
            [key: string]: unknown;
        };
        PageSnapshotDetail: components["schemas"]["PageSnapshotSummary"] & {
            yjs_state_base64: string;
        };
        PageSnapshotListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["PageSnapshotSummary"][];
        };
        PageSnapshotSummary: {
            actor_id: string | null;
            block_id: string;
            byte_size: number;
            /** Format: date-time */
            created_at: string;
            id: string;
            label?: string | null;
            state_vector_version: number;
            title: string;
            workspace_id: string;
        };
        PageUpdatesResponse: {
            follower_count: number;
            is_following: boolean;
            items: components["schemas"]["PageActivityItem"][];
            page_id: string;
        };
        PageVerification: {
            block_id: string;
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            expires_at: string | null;
            /** Format: date-time */
            expiry_notified_at: string | null;
            id: string;
            /** Format: email */
            owner_email?: string | null;
            owner_id: string;
            owner_name?: string | null;
            preset: components["schemas"]["VerificationPreset"];
            status: components["schemas"]["VerificationStatus"];
            /** Format: date-time */
            updated_at: string;
            /** Format: date-time */
            verified_at: string;
            verified_by: string | null;
            workspace_id: string;
        } | null;
        PageVerificationResponse: {
            verification: components["schemas"]["PageVerification"];
        };
        PageViewDailyPoint: {
            date: string;
            edits: number;
            unique_viewers: number;
            views: number;
        };
        PaginationQuery: {
            /** @default 50 */
            page_size: number;
            start_cursor?: string;
        };
        ParityFormulaCheck: {
            collection_id: string;
            collection_title: string;
            error: string | null;
            expression: string;
            matched: boolean;
            notion_value: string | null;
            property_id: string;
            property_name: string;
            row_id: string;
            row_title: string;
            yesson_value: string | null;
        };
        ParityPageSummary: {
            blocks_imported: number;
            comments_imported: number;
            external_id: string;
            files_rehosted: number;
            /** @enum {string} */
            kind: "page" | "database" | "row";
            skipped_ai_blocks: number;
            title: string;
            warnings_count: number;
            yesson_id: string;
        };
        ParityReport: {
            formula_checks: components["schemas"]["ParityFormulaCheck"][];
            /** Format: date-time */
            generated_at: string;
            job_id: string;
            pages: components["schemas"]["ParityPageSummary"][];
            skipped_ai_blocks: components["schemas"]["ParitySkippedBlock"][];
            source: components["schemas"]["ImportSource"];
            summary: components["schemas"]["ImportProgressStats"];
            warnings: components["schemas"]["ParityWarning"][];
            workspace_id: string;
        };
        ParitySkippedBlock: {
            external_block_id: string;
            external_page_id: string;
            notion_type: string;
            page_title: string;
            reason: string;
            yesson_page_id: string | null;
        };
        ParityWarning: {
            code: string;
            external_id: string | null;
            message: string;
            yesson_id: string | null;
        };
        ParseSamlMetadataRequest: {
            metadata_xml: string;
        };
        ParseSamlMetadataResponse: {
            certificate_pem: string;
            certificate_subject: string;
            certificate_valid_to: string;
            idp_entity_id: string;
            name_id_format: string | null;
            /** Format: uri */
            sso_url: string;
        };
        PasskeyAuthVerifyRequest: {
            challenge_id: string;
            response: {
                [key: string]: unknown;
            };
        };
        PasskeyAuthVerifyResponse: {
            credential_id: string;
            /** Format: date-time */
            mfa_verified_at: string;
            token?: string;
            /** @enum {boolean} */
            verified: true;
        };
        PasskeyChallengeOptionsResponse: {
            challenge_id: string;
            options: {
                [key: string]: unknown;
            };
        };
        PasskeyListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["PasskeySummary"][];
        };
        PasskeyRegisterVerifyRequest: {
            challenge_id: string;
            /** @default Passkey */
            label: string;
            response: {
                [key: string]: unknown;
            };
        };
        PasskeySummary: {
            backed_up: boolean;
            /** Format: date-time */
            created_at: string;
            credential_id: string;
            device_type: string;
            id: string;
            label: string;
            /** Format: date-time */
            last_used_at: string | null;
            transports: string[];
        };
        PasswordResetConfirmRequest: {
            new_password: string;
            token: string;
        };
        PasswordResetRequest: {
            /** Format: email */
            email: string;
            /** Format: uri */
            redirect_to?: string;
        };
        /** @enum {string} */
        PdfPageFormat: "A4" | "Letter";
        PermanentDeleteResponse: {
            /** @enum {boolean} */
            deleted: true;
            id: string;
        };
        /** @enum {string} */
        PermissionAction: "read" | "comment" | "edit_content" | "edit" | "share" | "delete";
        /** @enum {string} */
        PermissionLevel: "full_access" | "can_edit" | "can_edit_content" | "can_comment" | "can_view";
        PermissionRule: {
            block_id: string;
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            id: string;
            level: components["schemas"]["PermissionLevel"];
            subject_id: string | null;
            subject_type: components["schemas"]["PermissionSubjectType"];
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        PermissionRuleListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["PermissionRule"][];
        };
        /** @enum {string} */
        PermissionSubjectType: "workspace" | "teamspace" | "group" | "user" | "guest" | "public_link";
        PersonValueItem: {
            /** Format: email */
            email?: string;
            id: string;
            /**
             * @default user
             * @enum {string}
             */
            kind: "user" | "group";
            name?: string;
        };
        PlacePropertyValue: {
            address?: string | null;
            latitude?: number | null;
            longitude?: number | null;
            name: string;
        };
        PolicyCidr: string;
        PolicyDomainPattern: string;
        PolicyOrigin: string;
        PolicyTrustProxy: boolean | number | components["schemas"]["PolicyTrustProxyEntry"] | components["schemas"]["PolicyTrustProxyEntry"][];
        PolicyTrustProxyEntry: string;
        PrepareHostUpgradeRequest: {
            label?: string;
            target_version: string;
        };
        PrepareHostUpgradeResponse: {
            /** @enum {string} */
            health_check_url: "/health";
            pre_upgrade_backup: components["schemas"]["HostBackupSnapshotSummary"];
            /** @enum {boolean} */
            rollback_ready: true;
            upgrade: components["schemas"]["HostUpgradeStatusResponse"];
        };
        ProcessAutomationsRequest: {
            /** @default 15 */
            max_passes: number;
            workspace_id?: string;
        };
        ProcessAutomationsResponse: {
            events_processed: number;
            runs_cycle_stopped: number;
            runs_executed: number;
            runs_failed: number;
            runs_succeeded: number;
        };
        ProcessDueRemindersResponse: {
            delivered_count: number;
            notifications: components["schemas"]["InboxNotification"][];
        };
        ProcessNotificationsResponse: {
            activities_recorded: number;
            events_processed: number;
            notifications_created: number;
        };
        ProcessVerificationExpiryResponse: {
            block_ids: string[];
            expired_count: number;
            notifications_created: number;
        };
        ProcessWebhooksRequest: {
            /** Format: date-time */
            now?: string;
            workspace_id?: string;
        };
        ProcessWebhooksResponse: {
            deliveries_attempted: number;
            deliveries_enqueued: number;
            deliveries_failed: number;
            deliveries_retrying: number;
            deliveries_succeeded: number;
            events_scanned: number;
        };
        PropertyDef: {
            collection_id: string;
            config: {
                [key: string]: unknown;
            };
            /** Format: date-time */
            created_at: string;
            id: string;
            is_primary: boolean;
            is_visible: boolean;
            name: string;
            sort_key: string;
            type: components["schemas"]["PropertyType"];
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        /** @enum {string} */
        PropertyOptionColor: "default" | "gray" | "brown" | "orange" | "yellow" | "green" | "blue" | "purple" | "pink" | "red";
        /** @enum {string} */
        PropertyType: "title" | "text" | "number" | "select" | "multi_select" | "status" | "date" | "person" | "files" | "checkbox" | "url" | "email" | "phone" | "created_time" | "created_by" | "last_edited_time" | "last_edited_by" | "unique_id" | "place" | "relation" | "rollup" | "formula" | "button";
        PublicBreadcrumbItem: {
            icon?: string | null;
            id: string;
            title: string;
        };
        PublicCommentRequest: {
            actor_id?: string;
            body: string;
            page_id?: string;
        };
        PublicFormMetaResponse: {
            accept_responses: boolean;
            collection_id: string;
            confirmation_message: string;
            description: string;
            is_public: boolean;
            questions: components["schemas"]["PublicFormQuestion"][];
            share_slug: string;
            title: string;
            view_id: string;
        };
        PublicFormQuestion: {
            help_text: string;
            id: string;
            label: string;
            options?: components["schemas"]["SelectOption"][];
            property_id: string;
            property_type: components["schemas"]["PropertyType"];
            required: boolean;
        };
        PublicPageHeaderConfig: {
            /** @default true */
            show_breadcrumbs: boolean;
            /** @default true */
            show_icon: boolean;
            /** @default true */
            show_search: boolean;
        };
        PublicPageViewerCapabilities: {
            can_comment: boolean;
            can_duplicate: boolean;
            can_edit: boolean;
        };
        PublicPageViewResponse: {
            breadcrumbs: components["schemas"]["PublicBreadcrumbItem"][];
            children: components["schemas"]["PublicSubpageSummary"][];
            page: {
                html: string;
                icon_cover: {
                    [key: string]: unknown;
                };
                id: string;
                page_settings: {
                    [key: string]: unknown;
                };
                title: string;
                /** Format: date-time */
                updated_at: string;
            };
            publish: {
                allow_comments: boolean;
                allow_duplicate_as_template: boolean;
                allow_editing: boolean;
                allow_search_indexing: boolean;
                /** Format: date-time */
                expires_at: string | null;
                header_config: components["schemas"]["PublicPageHeaderConfig"];
                include_subpages: boolean;
                root_block_id: string;
                slug: components["schemas"]["PublishSlug"];
            };
            /** @enum {string} */
            robots_meta: "index, follow" | "noindex, nofollow";
            viewer_capabilities: components["schemas"]["PublicPageViewerCapabilities"];
        };
        PublicSubpageSummary: {
            icon?: string | null;
            id: string;
            title: string;
            /** Format: date-time */
            updated_at: string;
        };
        PublicSubtreeSearchHit: {
            block_id: string;
            breadcrumb_titles: string[];
            snippet: string;
            title: string;
        };
        PublicSubtreeSearchResponse: {
            hits: components["schemas"]["PublicSubtreeSearchHit"][];
            query: string;
            slug: components["schemas"]["PublishSlug"];
            total: number;
        };
        PublishedPage: {
            allow_comments: boolean;
            allow_duplicate_as_template: boolean;
            allow_editing: boolean;
            allow_search_indexing: boolean;
            block_id: string;
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            expires_at: string | null;
            header_config: components["schemas"]["PublicPageHeaderConfig"];
            id: string;
            include_subpages: boolean;
            is_published: boolean;
            page_title?: string;
            public_url: string;
            /** Format: date-time */
            published_at: string;
            published_by: string | null;
            slug: components["schemas"]["PublishSlug"];
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        } | null;
        PublishedPageListResponse: {
            items: components["schemas"]["PublishedPage"][];
        };
        PublishPageRequest: {
            actor_id?: string;
            allow_comments?: boolean;
            allow_duplicate_as_template?: boolean;
            allow_editing?: boolean;
            allow_search_indexing?: boolean;
            /** Format: date-time */
            expires_at?: string | null;
            header_config?: {
                /** @default true */
                show_breadcrumbs: boolean;
                /** @default true */
                show_icon: boolean;
                /** @default true */
                show_search: boolean;
            };
            include_subpages?: boolean;
            is_published?: boolean;
            slug?: components["schemas"]["PublishSlug"];
            workspace_id: string;
        };
        PublishSlug: string;
        /** @description Group or nested sub-group bucket with matched row IDs and count */
        QueryGroupBucket: Record<string, never>;
        RagBackfillCursor: {
            /** @default 0 */
            batch_number: number;
            /** @default null */
            last_page_id: string | null;
            /**
             * Format: date-time
             * @default null
             */
            last_updated_at: string | null;
        };
        RagBackfillJob: {
            /**
             * Format: date-time
             * @default null
             */
            completed_at: string | null;
            /** Format: date-time */
            created_at: string;
            /** @default null */
            created_by: string | null;
            cursor_state: components["schemas"]["RagBackfillCursor"];
            /** @default null */
            embedding_dimensions: number | null;
            /** @default null */
            embedding_model: string | null;
            /** @default null */
            error_message: string | null;
            id: string;
            /**
             * Format: date-time
             * @default null
             */
            paused_at: string | null;
            /** @default 60 */
            rate_limit_rpm: number;
            /**
             * Format: date-time
             * @default null
             */
            started_at: string | null;
            status: components["schemas"]["RagBackfillJobStatus"];
            telemetry: components["schemas"]["RagBackfillTelemetry"];
            trigger: components["schemas"]["RagBackfillTrigger"];
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        RagBackfillJobListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["RagBackfillJob"][];
        };
        /** @enum {string} */
        RagBackfillJobStatus: "pending" | "running" | "paused" | "completed" | "failed" | "cancelled";
        RagBackfillTelemetry: {
            /** @default 0 */
            chunks_created: number;
            /** @default 0 */
            chunks_deleted: number;
            /** @default 0 */
            chunks_embedded: number;
            /** @default 0 */
            chunks_reused_unchanged: number;
            /** @default 0 */
            estimated_cost_usd: number;
            /** @default 0 */
            pages_processed: number;
            /** @default 0 */
            pages_skipped_egress_opt_out: number;
            /** @default 0 */
            pages_total: number;
            /** @default 0 */
            tokens_embedded: number;
        };
        /** @enum {string} */
        RagBackfillTrigger: "manual" | "provider_change" | "dimension_change" | "reindex_workspace";
        RagChunkCitation: {
            chunk_id: string;
            chunk_index: number;
            content: string;
            content_hash: string;
            deep_link_uri: string;
            end_block_uuid: string;
            /** @default [] */
            heading_path: string[];
            page_id: string;
            page_title: string;
            start_block_uuid: string;
            /** @default null */
            teamspace_id: string | null;
            token_estimate: number;
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        RagChunkItem: {
            chunk_index: number;
            content: string;
            content_hash: string;
            /** Format: date-time */
            created_at: string;
            /**
             * Format: date-time
             * @default null
             */
            embedded_at: string | null;
            /** @default null */
            embedding_dimensions: number | null;
            /** @default null */
            embedding_model: string | null;
            end_block_uuid: string;
            has_embedding: boolean;
            /** @default [] */
            heading_path: string[];
            id: string;
            page_id: string;
            page_title: string;
            start_block_uuid: string;
            token_estimate: number;
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        RagChunkListResponse: {
            has_more: boolean;
            limit: number;
            /** @enum {string} */
            object: "list";
            offset: number;
            results: components["schemas"]["RagChunkItem"][];
            total: number;
        };
        RagChunkUpdateRequest: {
            content: string;
            heading_path?: string[];
            /** @default true */
            reembed: boolean;
        };
        RagEgressPolicy: {
            /** @default false */
            admin_consent_acknowledged: boolean;
            /** @default false */
            allow_external_egress: boolean;
            /** @default [] */
            allowed_domains: string[];
            /** @default false */
            disable_external_embeddings: boolean;
            /** @default [] */
            opted_out_teamspace_ids: string[];
        };
        /** @enum {string} */
        RagEmbeddingProviderMode: "disabled" | "local_openai_compatible" | "byo_external";
        /** @enum {string} */
        RagMatchSource: "lexical" | "semantic" | "rerank";
        RagProviderConfig: {
            /** Format: date-time */
            created_at: string;
            egress_policy?: components["schemas"]["RagEgressPolicy"];
            /** @default null */
            embedding_api_key_prefix: string | null;
            /**
             * Format: uri
             * @default null
             */
            embedding_base_url: string | null;
            /** @default null */
            embedding_dimensions: number | null;
            /** @default false */
            embedding_has_api_key: boolean;
            embedding_mode?: components["schemas"]["RagEmbeddingProviderMode"];
            /** @default null */
            embedding_model: string | null;
            /** @default false */
            enabled: boolean;
            id: string;
            /** @default false */
            pgvector_available: boolean;
            /** @default null */
            rerank_api_key_prefix: string | null;
            /**
             * Format: uri
             * @default null
             */
            rerank_base_url: string | null;
            /** @default false */
            rerank_has_api_key: boolean;
            rerank_mode?: components["schemas"]["RagRerankProviderMode"];
            /** @default null */
            rerank_model: string | null;
            /** Format: date-time */
            updated_at: string;
            /** @default null */
            updated_by: string | null;
            /** @default null */
            vector_store_api_key_prefix: string | null;
            /** @default null */
            vector_store_collection: string | null;
            /** @default false */
            vector_store_has_api_key: boolean;
            vector_store_kind?: components["schemas"]["RagVectorStoreKind"];
            /**
             * Format: uri
             * @default null
             */
            vector_store_url: string | null;
            workspace_id: string;
        };
        /** @enum {string} */
        RagRerankProviderMode: "disabled" | "local_openai_compatible" | "byo_external";
        RagRetrievalFilter: {
            block_types?: components["schemas"]["SearchBlockType"][];
            created_by?: string | null;
            /** Format: date-time */
            date_from?: string | null;
            /** Format: date-time */
            date_to?: string | null;
            in_page_id?: string | null;
            page_ids?: string[];
            teamspace_id?: string | null;
        };
        /** @enum {string} */
        RagRetrievalMode: "hybrid" | "lexical_only" | "semantic_only";
        RagRetrievalProvenance: {
            /** @enum {boolean} */
            acl_enforced: true;
            /** @enum {boolean} */
            untrusted_content: true;
            workspace_id: string;
        };
        RagRetrieveRequest: {
            filters?: components["schemas"]["RagRetrievalFilter"];
            /** @default 4000 */
            max_tokens: number;
            mode?: components["schemas"]["RagRetrievalMode"];
            query: string;
            /** @default 60 */
            rrf_k: number;
            /** @default 10 */
            top_k: number;
            /** @default true */
            use_rerank: boolean;
            workspace_id: string;
        };
        RagRetrieveResponse: {
            /** @default null */
            degradation_reason: string | null;
            /** @default false */
            degraded_to_lexical: boolean;
            mode_executed: components["schemas"]["RagRetrievalMode"];
            mode_requested: components["schemas"]["RagRetrievalMode"];
            provenance: components["schemas"]["RagRetrievalProvenance"];
            query: string;
            /** @default false */
            reranked: boolean;
            results: components["schemas"]["RagScoredChunk"][];
            total_tokens_estimate: number;
            truncated?: boolean;
            vector_store: components["schemas"]["RagVectorStoreKind"] | "none";
        };
        RagScoredChunk: {
            citation: components["schemas"]["RagChunkCitation"];
            /** @default null */
            lexical_rank: number | null;
            /** @default null */
            lexical_score: number | null;
            match_sources: components["schemas"]["RagMatchSource"][];
            /** @default null */
            rerank_score: number | null;
            score: number;
            /** @default null */
            semantic_rank: number | null;
            /** @default null */
            semantic_score: number | null;
        };
        /** @enum {string} */
        RagVectorStoreKind: "pgvector" | "qdrant";
        RcloneRemoteSecretsInput: {
            access_key_id?: string;
            client_secret?: string;
            crypt_password?: string;
            password?: string;
            secret_access_key?: string;
            token?: string;
        };
        RcloneRemoteSummary: {
            bucket: string | null;
            /** Format: date-time */
            created_at: string;
            encrypt_with_crypt: boolean;
            endpoint: string | null;
            folder_id: string | null;
            has_secrets: boolean;
            host: string | null;
            id: string;
            last_test_detail: string | null;
            last_test_ok: boolean | null;
            /** Format: date-time */
            last_tested_at: string | null;
            name: string;
            redacted_target: string;
            region: string | null;
            secret_keys_configured: string[];
            target_path: string;
            type: components["schemas"]["RcloneRemoteType"];
            /** Format: date-time */
            updated_at: string;
            username: string | null;
        };
        RcloneRemoteTestResponse: {
            /** Format: date-time */
            checked_at: string;
            command_preview: string;
            detail: string;
            ok: boolean;
            redacted_target: string;
            remote_id: string;
        };
        /** @enum {string} */
        RcloneRemoteType: "s3" | "r2" | "b2" | "gdrive" | "sftp" | "webdav" | "local";
        RecordPageViewRequest: {
            actor_id?: string | null;
            viewer_token?: string;
            workspace_id: string;
        };
        RecordPageViewResponse: {
            /** @enum {boolean} */
            recorded: true;
            unique_viewer_count: number;
            view_count: number;
            view_date: string;
        };
        RecordSuggestionEventRequest: {
            action: components["schemas"]["SuggestionAction"];
            author_id?: string;
            block_uuid?: string | null;
            /** @default  */
            deleted_text: string;
            /** @default  */
            inserted_text: string;
            suggestion_id: string;
            workspace_id: string;
        };
        RecoveryCodesResponse: {
            recovery_codes: string[];
        };
        RecoveryCodeVerifyRequest: {
            code: string;
        };
        RecoveryCodeVerifyResponse: {
            /** Format: date-time */
            mfa_verified_at: string;
            recovery_codes_remaining: number;
            token?: string;
            /** @enum {boolean} */
            verified: true;
        };
        /** @enum {string} */
        RecurrenceFrequency: "daily" | "weekly" | "monthly" | "yearly";
        RelationPropertyConfig: {
            /** @enum {number|null} */
            limit?: 1 | null;
            /**
             * @default single_property
             * @enum {string}
             */
            relation_type: "single_property" | "dual_property";
            synced_property_id?: string | null;
            synced_property_name?: string | null;
            target_collection_id: string;
        };
        Reminder: {
            block_uuid: string | null;
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            delivered_at: string | null;
            id: string;
            page_id: string;
            /** Format: date-time */
            remind_at: string;
            status: components["schemas"]["ReminderStatus"];
            title: string;
            /** Format: date-time */
            updated_at: string;
            user_id: string;
            workspace_id: string;
        };
        ReminderListResponse: {
            items: components["schemas"]["Reminder"][];
        };
        /** @enum {string} */
        ReminderStatus: "scheduled" | "delivered" | "dismissed" | "cancelled";
        ResolveCommentThreadRequest: {
            status: components["schemas"]["CommentThreadStatus"];
            workspace_id: string;
        };
        ResolvedSecurityControl: {
            category: components["schemas"]["SecurityControlCategory"];
            description: string;
            deviatesFromPreset: boolean;
            effectiveValue: boolean | number | string;
            key: components["schemas"]["SecurityControlKey"];
            label: string;
            lockedByHigherLayer: boolean;
            lockedBySource: components["schemas"]["SecurityPolicySource"] & (string | null);
            presetValue: boolean | number | string;
            scope: components["schemas"]["SecurityControlScope"];
            source: components["schemas"]["SecurityPolicySource"];
        };
        ResolvedSecurityProfile: {
            active_preset: components["schemas"]["SecurityPreset"];
            controls: {
                [key: string]: components["schemas"]["ResolvedSecurityControl"];
            };
            custom_override_count: number;
            is_remote_session: boolean;
            local_only_active: boolean;
            preset_locked_by_host: boolean;
            preset_source: components["schemas"]["SecurityPolicySource"];
            teamspace_id: string | null;
            warnings: components["schemas"]["SecurityExposureWarning"][];
            workspace_id: string;
        };
        /** @enum {string} */
        RestoreDrillGateId: "dump_checksum" | "pg_restore" | "row_counts_match" | "blob_integrity" | "yesson_health_check";
        RestoreDrillGateResult: {
            detail: string;
            duration_ms: number;
            id: components["schemas"]["RestoreDrillGateId"];
            label: string;
            /** @enum {string} */
            status: "pass" | "fail";
        };
        RestoreSnapshotRequest: {
            actor_id?: string | null;
            workspace_id: string;
        };
        RestoreSnapshotResponse: {
            block_id: string;
            new_version: number;
            pre_restore_snapshot_id: string | null;
            /** @enum {boolean} */
            restored: true;
            snapshot_id: string;
        };
        ResumeNotionApiImportRequest: {
            /** Format: uri */
            api_base_url?: string;
            notion_token: string;
            /** @default 2022-06-28 */
            notion_version: string;
            /** @default false */
            wait: boolean;
            workspace_id: string;
        };
        RetrievalBlockWindowResponse: {
            blocks: components["schemas"]["RetrievalWindowBlock"][];
            has_more_after: boolean;
            has_more_before: boolean;
            heading_path: string[];
            /** @enum {string} */
            object: "retrieval_block_window";
            page_id: string;
            page_title: string;
            provenance: components["schemas"]["RetrievalProvenanceEnvelope"];
            request_id: string;
            target_block_id: string;
            total_tokens_estimate: number;
            truncated: boolean;
            /** Format: date-time */
            updated_at?: string;
        };
        RetrievalCitedChunk: components["schemas"]["RagChunkCitation"] & {
            url: string;
        };
        RetrievalGraphBacklink: {
            deep_link_uri: string;
            kind: string;
            snippet: string;
            source_page_id: string;
            source_title: string;
            /** Format: date-time */
            updated_at: string;
            url: string;
        };
        RetrievalGraphNode: components["schemas"]["GraphNode"] & {
            deep_link_uri: string;
            url: string;
        };
        RetrievalGraphResponse: {
            backlinks: components["schemas"]["RetrievalGraphBacklink"][];
            depth: number;
            /** @enum {string} */
            direction: "both" | "incoming" | "outgoing";
            edges: components["schemas"]["GraphEdge"][];
            nodes: components["schemas"]["RetrievalGraphNode"][];
            /** @enum {string} */
            object: "retrieval_graph";
            provenance: components["schemas"]["RetrievalProvenanceEnvelope"];
            request_id: string;
            seed_page_ids: string[];
            truncated: boolean;
        };
        RetrievalOutlineChildPage: {
            deep_link_uri: string;
            id: string;
            title: string;
            /** @enum {string} */
            type: "page" | "database" | "row";
            url: string;
        };
        RetrievalOutlineHeading: {
            block_count: number;
            block_id: string;
            deep_link_uri: string;
            estimated_tokens: number;
            heading_path: string[];
            level: number;
            text: string;
            url: string;
        };
        RetrievalPageOutlineResponse: {
            block_count: number;
            child_pages: components["schemas"]["RetrievalOutlineChildPage"][];
            deep_link_uri: string;
            estimated_tokens: number;
            headings: components["schemas"]["RetrievalOutlineHeading"][];
            /** @enum {string} */
            object: "retrieval_page_outline";
            page_id: string;
            parent_id: string | null;
            properties?: {
                [key: string]: unknown;
            };
            provenance: components["schemas"]["RetrievalProvenanceEnvelope"];
            request_id: string;
            teamspace_id: string | null;
            title: string;
            truncated: boolean;
            /** @enum {string} */
            type: "page" | "database" | "row";
            /** Format: date-time */
            updated_at: string;
            url: string;
        };
        RetrievalProvenanceEnvelope: {
            /** @enum {boolean} */
            acl_enforced: true;
            /** @enum {string} */
            trust_level: "untrusted_workspace_data";
            /** @enum {boolean} */
            untrusted_content: true;
            workspace_id: string;
        };
        RetrievalSearchHit: {
            citation: components["schemas"]["RetrievalCitedChunk"];
            /** @default null */
            lexical_rank: number | null;
            /** @default null */
            lexical_score: number | null;
            match_sources: components["schemas"]["RagMatchSource"][];
            /** @default null */
            rerank_score: number | null;
            score: number;
            /** @default null */
            semantic_rank: number | null;
            /** @default null */
            semantic_score: number | null;
        };
        RetrievalSearchRequest: {
            filters?: components["schemas"]["RagRetrievalFilter"];
            /** @default 4000 */
            max_tokens: number;
            mode?: components["schemas"]["RagRetrievalMode"];
            query: string;
            /** @default 60 */
            rrf_k: number;
            /** @default 10 */
            top_k: number;
            /** @default true */
            use_rerank: boolean;
        };
        RetrievalSearchResponse: {
            degradation_reason: string | null;
            degraded_to_lexical: boolean;
            mode_executed: components["schemas"]["RagRetrievalMode"];
            mode_requested: components["schemas"]["RagRetrievalMode"];
            /** @enum {string} */
            object: "retrieval_search_result";
            provenance: components["schemas"]["RetrievalProvenanceEnvelope"];
            query: string;
            request_id: string;
            reranked: boolean;
            results: components["schemas"]["RetrievalSearchHit"][];
            total_tokens_estimate: number;
            truncated: boolean;
            vector_store: components["schemas"]["RagVectorStoreKind"] | "none";
        };
        RetrievalWindowBlock: {
            block_id: string;
            block_type: string;
            deep_link_uri: string;
            heading_path: string[];
            position: number;
            relation: components["schemas"]["RetrievalWindowBlockRelation"];
            text: string;
            token_estimate: number;
            url: string;
        };
        /** @enum {string} */
        RetrievalWindowBlockRelation: "parent" | "before" | "target" | "after" | "child";
        RevokeAllSessionsRequest: {
            /** @default true */
            except_current: boolean;
        };
        RevokeAllSessionsResponse: {
            except_current: boolean;
            revoked_count: number;
        };
        RevokeSessionResponse: {
            /** @enum {boolean} */
            revoked: true;
            session_id: string;
        };
        RollbackHostUpgradeRequest: {
            backup_id: string;
            reason?: string;
        };
        RollbackHostUpgradeResponse: {
            rolled_back_to_backup_id: string;
            upgrade: components["schemas"]["HostUpgradeStatusResponse"];
            verified_manifest_sha256: string;
        };
        /**
         * @default show_original
         * @enum {string}
         */
        RollupFunction: "show_original" | "show_unique" | "count_all" | "count_values" | "count_unique" | "count_empty" | "count_not_empty" | "percent_empty" | "percent_not_empty" | "sum" | "average" | "median" | "min" | "max" | "range" | "earliest_date" | "latest_date" | "date_range" | "checked" | "unchecked" | "percent_checked";
        RollupPropertyConfig: {
            function?: components["schemas"]["RollupFunction"];
            relation_property_id: string;
            rollup_property_id: string;
        };
        RotateIntegrationSecretResponse: {
            client_secret_prefix?: string;
            integration_app_id: string;
            secret: string;
            token?: components["schemas"]["IntegrationTokenSummary"];
        };
        RotateWebhookSecretResponse: {
            id: string;
            secret_prefix: string;
            signing_secret: string;
        };
        /** @enum {string} */
        RouteSecurityClassification: "public_unauthenticated" | "workspace_acl" | "workspace_admin" | "host_admin" | "bot_acl" | "scim_bearer";
        RunRestoreDrillRequest: {
            backup_id?: string;
        };
        RunTrashRetentionPurgeResponse: {
            /** Format: date-time */
            cutoff_iso: string | null;
            purged_blocks: number;
            workspaces_scanned: number;
        };
        ScimEmail: {
            primary?: boolean;
            type?: string;
            /** Format: email */
            value: string;
        };
        ScimError: {
            detail: string;
            schemas: string[];
            scimType?: string;
            status: string;
        };
        ScimGroup: {
            displayName: string;
            externalId?: string | null;
            id?: string;
            /** @default [] */
            members: components["schemas"]["ScimGroupMember"][];
            meta?: components["schemas"]["ScimMeta"];
            /**
             * @default [
             *       "urn:ietf:params:scim:schemas:core:2.0:Group"
             *     ]
             */
            schemas: string[];
        };
        ScimGroupMember: {
            $ref?: string;
            display?: string;
            value: string;
        };
        ScimListResponse: {
            itemsPerPage: number;
            Resources: unknown[];
            schemas: string[];
            startIndex: number;
            totalResults: number;
        };
        ScimMeta: {
            /** Format: date-time */
            created?: string;
            /** Format: date-time */
            lastModified?: string;
            location?: string;
            resourceType: string;
        };
        ScimName: {
            familyName?: string;
            formatted?: string;
            givenName?: string;
        };
        ScimPatchOperation: {
            op: string;
            path?: string;
            value?: unknown;
        };
        ScimPatchRequest: {
            Operations: components["schemas"]["ScimPatchOperation"][];
            schemas?: string[];
        };
        ScimTokenListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["ScimTokenSummary"][];
        };
        ScimTokenSummary: {
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            id: string;
            /** Format: date-time */
            last_used_at: string | null;
            name: string;
            /** Format: date-time */
            revoked_at: string | null;
            token_prefix: string;
            workspace_id: string;
        };
        ScimUser: {
            /** @default true */
            active: boolean;
            displayName?: string;
            emails?: components["schemas"]["ScimEmail"][];
            externalId?: string | null;
            groups?: components["schemas"]["ScimUserGroupRef"][];
            id?: string;
            meta?: components["schemas"]["ScimMeta"];
            name?: components["schemas"]["ScimName"];
            /**
             * @default [
             *       "urn:ietf:params:scim:schemas:core:2.0:User"
             *     ]
             */
            schemas: string[];
            userName: string;
        };
        ScimUserGroupRef: {
            $ref?: string;
            display?: string;
            value: string;
        };
        /** @enum {string} */
        SearchBlockType: "page" | "database" | "row";
        /** @enum {string} */
        SearchMatchSource: "title" | "content" | "both";
        SearchPropertyFilter: {
            property_id: string;
            value?: string | number | boolean;
            values?: (string | number | boolean)[];
        };
        SearchQuery: {
            block_types?: components["schemas"]["SearchBlockType"][];
            created_by?: string | null;
            /** Format: date-time */
            date_from?: string | null;
            /** Format: date-time */
            date_to?: string | null;
            fuzzy?: boolean;
            in_page_id?: string | null;
            /** @default 20 */
            limit: number;
            /** @default 0 */
            offset: number;
            property_filters?: components["schemas"]["SearchPropertyFilter"][];
            /** @default  */
            query: string;
            search_cursor?: string | null;
            sort?: components["schemas"]["SearchSort"];
            tags?: string[];
            teamspace_id?: string | null;
            /** @default false */
            title_only: boolean;
            workspace_id: string;
        };
        SearchResponse: {
            engine: string;
            /** @default false */
            has_more: boolean;
            items: components["schemas"]["SearchResultItem"][];
            /** @default null */
            next_cursor: string | null;
            query: string;
            total: number;
            /** @default false */
            total_is_estimate: boolean;
            used_fuzzy_fallback?: boolean;
        };
        SearchResultItem: {
            block_type?: string;
            block_uuid: string | null;
            breadcrumb_titles: string[];
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            icon_cover: components["schemas"]["IconCover"];
            match_source: components["schemas"]["SearchMatchSource"];
            page_id: string;
            parent_id: string | null;
            score: number;
            snippet: string;
            snippet_html?: string;
            teamspace_id: string | null;
            title: string;
            /** Format: date-time */
            updated_at: string;
        };
        /** @enum {string} */
        SearchSort: "relevance" | "edited_desc" | "edited_asc" | "created_desc" | "created_asc";
        /** @enum {string} */
        SecurityControlCategory: "auth_mfa_sso" | "session_ttls" | "network_egress" | "sharing_sandboxing" | "crypto_signed_urls" | "rate_limits_audit";
        /** @enum {string} */
        SecurityControlKey: "require_auth" | "mfa_enforcement" | "enforce_sso" | "owner_break_glass_enabled" | "require_verified_email_domains" | "allow_password_signup" | "session_idle_ttl_seconds" | "session_absolute_ttl_seconds" | "require_secure_cookies" | "local_only_loopback_enforced" | "require_https_tls" | "hsts_max_age_seconds" | "strict_cors_allowlist" | "csrf_double_submit_required" | "ip_allowlist_required" | "egress_policy_mode" | "disable_public_api" | "disable_remote_mcp_http" | "disable_public_page_sharing" | "disable_guest_invites" | "disable_export" | "disable_duplicate_to_other_workspaces" | "disable_custom_html_sandbox" | "strict_upload_magic_bytes" | "require_usercontent_origin" | "blob_signed_url_ttl_seconds" | "require_external_encryption_keyring" | "public_api_rate_limit_per_minute" | "auth_rate_limit_per_minute" | "audit_retention_min_days" | "require_audit_log_immutability";
        SecurityControlOverrides: {
            allow_password_signup?: boolean;
            audit_retention_min_days?: number;
            auth_rate_limit_per_minute?: number;
            blob_signed_url_ttl_seconds?: number;
            csrf_double_submit_required?: boolean;
            disable_custom_html_sandbox?: boolean;
            disable_duplicate_to_other_workspaces?: boolean;
            disable_export?: boolean;
            disable_guest_invites?: boolean;
            disable_public_api?: boolean;
            disable_public_page_sharing?: boolean;
            disable_remote_mcp_http?: boolean;
            egress_policy_mode?: components["schemas"]["EgressPolicyMode"];
            enforce_sso?: boolean;
            hsts_max_age_seconds?: number;
            ip_allowlist_required?: boolean;
            local_only_loopback_enforced?: boolean;
            mfa_enforcement?: components["schemas"]["MfaEnforcement"];
            owner_break_glass_enabled?: boolean;
            public_api_rate_limit_per_minute?: number;
            require_audit_log_immutability?: boolean;
            require_auth?: boolean;
            require_external_encryption_keyring?: boolean;
            require_https_tls?: boolean;
            require_secure_cookies?: boolean;
            require_usercontent_origin?: boolean;
            require_verified_email_domains?: boolean;
            session_absolute_ttl_seconds?: number;
            session_idle_ttl_seconds?: number;
            strict_cors_allowlist?: boolean;
            strict_upload_magic_bytes?: boolean;
        };
        /** @enum {string} */
        SecurityControlScope: "instance" | "workspace" | "teamspace";
        SecurityExposureWarning: {
            category: components["schemas"]["SecurityControlCategory"];
            code: string;
            control_key?: components["schemas"]["SecurityControlKey"] & (string | null);
            message: string;
            severity: components["schemas"]["SecurityExposureWarningSeverity"];
            title: string;
        };
        /** @enum {string} */
        SecurityExposureWarningSeverity: "info" | "warning" | "critical";
        /** @enum {string} */
        SecurityPolicySource: "instance_config" | "instance_env" | "preset" | "workspace" | "teamspace" | "default";
        /** @enum {string} */
        SecurityPreset: "local_only" | "low" | "medium" | "high" | "extreme";
        SecurityProfileControls: {
            allow_password_signup: boolean;
            audit_retention_min_days: number;
            auth_rate_limit_per_minute: number;
            blob_signed_url_ttl_seconds: number;
            csrf_double_submit_required: boolean;
            disable_custom_html_sandbox: boolean;
            disable_duplicate_to_other_workspaces: boolean;
            disable_export: boolean;
            disable_guest_invites: boolean;
            disable_public_api: boolean;
            disable_public_page_sharing: boolean;
            disable_remote_mcp_http: boolean;
            egress_policy_mode: components["schemas"]["EgressPolicyMode"];
            enforce_sso: boolean;
            hsts_max_age_seconds: number;
            ip_allowlist_required: boolean;
            local_only_loopback_enforced: boolean;
            mfa_enforcement: components["schemas"]["MfaEnforcement"];
            owner_break_glass_enabled: boolean;
            public_api_rate_limit_per_minute: number;
            require_audit_log_immutability: boolean;
            require_auth: boolean;
            require_external_encryption_keyring: boolean;
            require_https_tls: boolean;
            require_secure_cookies: boolean;
            require_usercontent_origin: boolean;
            require_verified_email_domains: boolean;
            session_absolute_ttl_seconds: number;
            session_idle_ttl_seconds: number;
            strict_cors_allowlist: boolean;
            strict_upload_magic_bytes: boolean;
        };
        SelectOption: {
            color?: components["schemas"]["PropertyOptionColor"];
            id: string;
            name: string;
        };
        SelectPropertyConfig: {
            /** @default [] */
            options: components["schemas"]["SelectOption"][];
        };
        SendEmailDigestResponse: {
            notifications_marked: number;
            recipients_emailed: number;
            /** @enum {string} */
            transport: "smtp" | "custom" | "disabled";
        };
        SendNotificationAction: {
            /** @default  */
            message: string;
            /** @default [] */
            recipient_ids: string[];
            recipient_property_id?: string | null;
            /** @default [] */
            recipient_tokens: "trigger_actor"[];
            title: string;
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            type: "send_notification";
        };
        SendWebhookAction: {
            /** @default {} */
            custom_payload: {
                [key: string]: unknown;
            };
            has_secret?: boolean;
            /** @default {} */
            headers: {
                [key: string]: string;
            };
            /** @default true */
            include_row_properties: boolean;
            /**
             * @default POST
             * @enum {string}
             */
            method: "POST";
            redacted_header_keys?: string[];
            secret?: string | null;
            secret_prefix?: string | null;
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            type: "send_webhook";
            /** Format: uri */
            url: string;
        };
        /** @enum {string} */
        ServiceStatus: "up" | "down" | "unconfigured";
        SessionSummary: {
            /** Format: date-time */
            absolute_expires_at: string;
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            expires_at: string;
            id: string;
            ip_address: string | null;
            is_current: boolean;
            /** Format: date-time */
            last_activity_at: string;
            /** Format: date-time */
            mfa_verified_at: string | null;
            user_agent: string | null;
            user_id: string;
        };
        Sha256Hex: string;
        /** @enum {string} */
        ShareAccessSource: "explicit" | "inherited" | "implicit";
        ShareEntry: {
            display_name: string;
            email: string | null;
            inherited: boolean;
            level: components["schemas"]["PermissionLevel"];
            rule_id: string;
            source_block_id: string;
            source_block_title: string | null;
            subject_id: string;
            subject_type: components["schemas"]["ShareSubjectType"];
        };
        ShareGeneralAccess: {
            inherited_from_block_id: string | null;
            inherited_from_title: string | null;
            level: components["schemas"]["PermissionLevel"] & (string | null);
            mode: components["schemas"]["GeneralAccessMode"];
            source: components["schemas"]["ShareAccessSource"];
        };
        ShareInviteRequest: {
            actor_id?: string | null;
            /** Format: email */
            email?: string;
            group_id?: string;
            level: components["schemas"]["PermissionLevel"];
            workspace_id: string;
        };
        ShareInviteResult: {
            invite_id: string | null;
            invite_token: string | null;
            /** @enum {string} */
            kind: "rule" | "guest_invite";
            rule_id: string | null;
            snapshot: components["schemas"]["ShareSnapshot"];
            /** @enum {string} */
            subject_type: "user" | "guest" | "group";
        };
        SharePendingInvite: {
            /** Format: date-time */
            created_at: string;
            /** Format: email */
            email: string;
            id: string;
            level: components["schemas"]["PermissionLevel"];
        };
        ShareSnapshot: {
            actor_level: components["schemas"]["EffectivePermissionLevel"];
            block_id: string;
            capabilities: components["schemas"]["EffectivePermissionCapabilities"];
            entries: components["schemas"]["ShareEntry"][];
            general_access: components["schemas"]["ShareGeneralAccess"];
            is_top_level: boolean;
            parent_id: string | null;
            pending_invites: components["schemas"]["SharePendingInvite"][];
            restrict_access: boolean;
            title: string;
            workspace_id: string;
        };
        /** @enum {string} */
        ShareSubjectType: "user" | "guest" | "group" | "teamspace";
        ShowConfirmationAction: {
            /** @default Cancel */
            cancel_label: string;
            /** @default Continue */
            confirm_label: string;
            /** @default Confirm to run the remaining actions. */
            message: string;
            /** @default Are you sure? */
            title: string;
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            type: "show_confirmation";
        };
        SignInEmailRequest: {
            break_glass?: boolean;
            /** Format: email */
            email: string;
            password: string;
            workspace_id?: string;
        };
        SignUpEmailRequest: {
            /** Format: uri */
            avatar_url?: string | null;
            /** Format: email */
            email: string;
            name: string;
            password: string;
        };
        SinglePagePdfExportRequest: {
            actor_id?: string;
            /** @default true */
            include_cover: boolean;
            pdf_page_format?: components["schemas"]["PdfPageFormat"];
            workspace_id: string;
        };
        /**
         * @default ascending
         * @enum {string}
         */
        SortDirection: "ascending" | "descending";
        /** @enum {string} */
        SsoDefaultRole: "member" | "guest";
        SsoDiscoverProviderSummary: {
            id: string;
            initiate_url: string;
            name: string;
            preset: components["schemas"]["SsoPreset"];
            protocol: components["schemas"]["SsoProtocol"];
            workspace_id: string;
        };
        SsoDiscoverRequest: {
            /** Format: email */
            email?: string;
            workspace_id?: string;
        };
        SsoDiscoverResponse: {
            owner_break_glass_enabled: boolean;
            providers: components["schemas"]["SsoDiscoverProviderSummary"][];
            sso_enforced: boolean;
        };
        SsoInitiateRequest: {
            redirect_to?: string;
        };
        SsoInitiateResponse: {
            protocol: components["schemas"]["SsoProtocol"];
            provider_id: string;
            /** Format: uri */
            redirect_url: string;
            request_id: string | null;
            state: string;
        };
        /** @enum {string} */
        SsoPreset: "custom" | "google_workspace" | "authentik" | "keycloak";
        /** @enum {string} */
        SsoProtocol: "saml" | "oidc";
        SsoProvider: {
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            default_role: components["schemas"]["SsoDefaultRole"];
            enabled: boolean;
            id: string;
            jit_provisioning: boolean;
            name: string;
            oidc_authorization_endpoint: string | null;
            /** Format: uri */
            oidc_callback_url: string;
            oidc_client_id: string | null;
            oidc_client_secret_prefix: string | null;
            oidc_has_client_secret: boolean;
            oidc_issuer_url: string | null;
            oidc_jwks_uri: string | null;
            oidc_scopes: string;
            oidc_token_endpoint: string | null;
            oidc_userinfo_endpoint: string | null;
            preset: components["schemas"]["SsoPreset"];
            protocol: components["schemas"]["SsoProtocol"];
            saml_clock_skew_seconds: number;
            saml_idp_certificate_pem: string | null;
            saml_idp_entity_id: string | null;
            saml_metadata_xml: string | null;
            saml_name_id_format: string | null;
            saml_sp_entity_id: string | null;
            saml_sso_url: string | null;
            saml_want_assertions_signed: boolean;
            /** Format: uri */
            sp_acs_url: string;
            /** Format: uri */
            sp_metadata_url: string;
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        SsoProviderListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["SsoProvider"][];
        };
        StartHtmlImportRequest: {
            /** @default imported.html */
            filename: string;
            html?: string;
            html_base64?: string;
            parent_id?: string | null;
            title?: string;
            workspace_id: string;
        };
        StartMarkdownVaultImportRequest: {
            /** @default vault.zip */
            filename: string;
            files?: components["schemas"]["MarkdownVaultFileInput"][];
            folder_path?: string;
            parent_id?: string | null;
            workspace_id: string;
            zip_base64?: string;
        };
        StartNotionApiImportRequest: {
            /** Format: uri */
            api_base_url?: string;
            /** @default true */
            include_comments: boolean;
            notion_token: string;
            /** @default 2022-06-28 */
            notion_version: string;
            resume_job_id?: string;
            root_page_id?: string;
            /** @default false */
            wait: boolean;
            workspace_id: string;
        };
        StartNotionZipImportRequest: {
            /** @default notion-export.zip */
            filename: string;
            /** @default true */
            wait: boolean;
            workspace_id: string;
            zip_base64: string;
        };
        StartRagBackfillRequest: {
            /** @default false */
            force_reembed: boolean;
            /** @default 60 */
            rate_limit_rpm: number;
            trigger?: components["schemas"]["RagBackfillTrigger"];
        };
        StartStorageMigrationRequest: {
            /** @default false */
            async: boolean;
            /** @default 4 */
            concurrency: number;
            destination: components["schemas"]["StorageTargetConfig"];
            /** @default false */
            dry_run: boolean;
            /** @default blobs/sha256/ */
            prefix: string;
            source?: components["schemas"]["StorageTargetConfig"];
            /** @default true */
            verify: boolean;
        };
        StatusGroup: {
            color?: components["schemas"]["PropertyOptionColor"];
            key: components["schemas"]["StatusGroupKey"];
            /** @enum {string} */
            name: "To-do" | "In progress" | "Complete";
            /** @default [] */
            option_ids: string[];
        };
        /** @enum {string} */
        StatusGroupKey: "to_do" | "in_progress" | "complete";
        StatusPropertyConfig: {
            groups: components["schemas"]["StatusGroup"][];
            options: components["schemas"]["SelectOption"][];
        };
        StorageCutoverRequest: {
            confirm_driver: components["schemas"]["StorageDriver"];
            job_id: string;
        };
        StorageCutoverResponse: {
            active_storage: components["schemas"]["HostStorageActiveConfig"];
            env_snippet_redacted: string;
            previous_driver: components["schemas"]["StorageDriver"];
            restart_required: boolean;
            /** @enum {boolean} */
            switched: true;
            verified_blob_count: number;
            verified_job_id: string;
        };
        /** @enum {string} */
        StorageDriver: "local-fs" | "s3" | "gdrive";
        StorageMigrationEvent: {
            /** @enum {string} */
            action: "migrated" | "skipped" | "verified" | "failed";
            bytes?: number;
            error?: string;
            key: string;
            /** Format: date-time */
            timestamp: string;
        };
        StorageMigrationFailure: {
            error: string;
            key: string;
        };
        StorageMigrationJob: {
            bytes_transferred: number;
            /** Format: date-time */
            completed_at: string | null;
            cutover_block_reason: string | null;
            cutover_eligible: boolean;
            destination_driver: components["schemas"]["StorageDriver"];
            destination_uri_redacted: string;
            dry_run: boolean;
            duration_ms: number;
            failed: number;
            failures: components["schemas"]["StorageMigrationFailure"][];
            id: string;
            migrated: number;
            percent: number;
            prefix: string;
            processed_count: number;
            recent_events: components["schemas"]["StorageMigrationEvent"][];
            skipped: number;
            source_driver: components["schemas"]["StorageDriver"];
            source_uri_redacted: string;
            /** Format: date-time */
            started_at: string;
            status: components["schemas"]["StorageMigrationJobStatus"];
            total_scanned: number;
            verified: number;
            verify: boolean;
        };
        /** @enum {string} */
        StorageMigrationJobStatus: "running" | "completed" | "failed";
        StorageMigrationListResponse: {
            active_storage: components["schemas"]["HostStorageActiveConfig"];
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["StorageMigrationJob"][];
        };
        StorageTargetConfig: {
            /** @enum {string} */
            driver: "local-fs";
            root_dir: string;
        } | {
            access_key_id?: string;
            bucket: string;
            /** @enum {string} */
            driver: "s3";
            /** Format: uri */
            endpoint?: string;
            /** @default true */
            force_path_style: boolean;
            /** @default us-east-1 */
            region: string;
            secret_access_key?: string;
        } | {
            access_token?: string;
            /** Format: uri */
            api_base_url?: string;
            /** @enum {string} */
            driver: "gdrive";
            folder_id: string;
            oauth_client_id?: string;
            oauth_client_secret?: string;
            oauth_refresh_token?: string;
            /** Format: uri */
            oauth_token_url?: string;
            /** Format: uri */
            upload_base_url?: string;
        };
        /** @default null */
        SubItemsConfig: {
            enabled: boolean;
            parent_property_id: string;
            sub_item_property_id: string;
        } | null;
        /** @enum {string} */
        SuggestionAction: "created" | "accepted" | "rejected";
        /** @enum {string} */
        SummaryCalculation: "count_all" | "count_values" | "count_unique" | "count_empty" | "count_not_empty" | "percent_empty" | "percent_not_empty" | "sum" | "average" | "median" | "min" | "max" | "range" | "earliest_date" | "latest_date" | "date_range" | "checked" | "unchecked" | "percent_checked";
        SystemTemplateCatalogItem: {
            category: components["schemas"]["SystemTemplateCategory"];
            creates_tasks_database: boolean;
            description: string;
            highlights: string[];
            icon: string;
            id: components["schemas"]["SystemTemplateId"];
            /** @enum {boolean} */
            is_free: true;
            name: string;
        };
        SystemTemplateCatalogResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["SystemTemplateCatalogItem"][];
        };
        /** @enum {string} */
        SystemTemplateCategory: "projects" | "docs" | "meetings" | "engineering";
        /** @enum {string} */
        SystemTemplateId: "projects_and_tasks" | "wiki_docs" | "meeting_notes" | "issue_tracker" | "sprints";
        /** @default null */
        TasksDatabaseConfig: {
            assignee_property_id: string;
            /** @default null */
            due_date_property_id: string | null;
            enabled: boolean;
            status_property_id: string;
        } | null;
        Teamspace: {
            /** Format: date-time */
            archived_at: string | null;
            /** Format: date-time */
            created_at: string;
            /** @enum {string|null} */
            current_user_role?: "owner" | "member" | null;
            description: string;
            icon: string;
            id: string;
            is_default: boolean;
            is_member?: boolean;
            member_count?: number;
            name: string;
            security_policy?: components["schemas"]["TeamspaceSecurityPolicy"];
            /** Format: date-time */
            updated_at: string;
            visibility: components["schemas"]["TeamspaceVisibility"];
            workspace_id: string;
        };
        TeamspaceListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["Teamspace"][];
        };
        TeamspaceMember: {
            /** Format: date-time */
            created_at: string;
            role: components["schemas"]["TeamspaceMemberRole"];
            teamspace_id: string;
            user_id: string;
            workspace_id: string;
        };
        TeamspaceMemberDetail: {
            /** Format: date-time */
            created_at: string;
            /** @enum {string} */
            role: "owner" | "member";
            teamspace_id: string;
            user?: {
                avatar_url: string | null;
                /** Format: email */
                email: string;
                id: string;
                name: string;
            };
            user_id: string;
            workspace_id: string;
        };
        TeamspaceMemberDetailListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["TeamspaceMemberDetail"][];
        };
        /** @enum {string} */
        TeamspaceMemberRole: "owner" | "member";
        TeamspaceMutationWorkspaceBody: {
            actor_id?: string | null;
            workspace_id: string;
        };
        /** @default {} */
        TeamspaceSecurityPolicy: {
            disable_duplicate_to_other_workspaces?: boolean | null;
            disable_export?: boolean | null;
            disable_guest_invites?: boolean | null;
            disable_public_page_sharing?: boolean | null;
        };
        /** @enum {string} */
        TeamspaceVisibility: "open" | "closed" | "private";
        /** @default null */
        TemplateRecurrence: {
            cron_expression?: string;
            day_of_month?: number;
            days_of_week?: number[];
            /** @default true */
            enabled: boolean;
            frequency: components["schemas"]["RecurrenceFrequency"];
            /** @default 1 */
            interval: number;
            /** Format: date-time */
            last_run_at?: string | null;
            month_of_year?: number;
            /** Format: date-time */
            next_run_at?: string | null;
            starts_at?: string | null;
            /** @default 09:00 */
            time_of_day: string;
            /** @default UTC */
            timezone: string;
        } | null;
        TestGDriveConnectivityRequest: {
            folder_id?: string;
            mode?: components["schemas"]["GDriveAuthMode"];
            rclone_s3_bucket?: string;
            /** Format: uri */
            rclone_s3_endpoint?: string;
        };
        TestTranslationConnectionRequest: {
            api_key?: string | null;
            /** Format: uri */
            endpoint_url: string;
            model_name?: string | null;
            provider_type: components["schemas"]["TranslationProviderType"];
            target_locale?: components["schemas"]["TranslationTargetLocale"];
        };
        TestTranslationConnectionResponse: {
            latency_ms: number;
            ok: boolean;
            reason: components["schemas"]["TranslationFailureReason"];
            sample: string | null;
        };
        ToggleCommentReactionRequest: {
            emoji: string;
            user_id?: string;
            workspace_id: string;
        };
        ToggleCommentReactionResponse: {
            added: boolean;
            emoji: string;
            message_id: string;
            reactions: components["schemas"]["CommentReactionGroup"][];
        };
        TogglePageFollowRequest: {
            following: boolean;
            user_id?: string;
            workspace_id: string;
        };
        TotpCodeRequest: {
            code: string;
        };
        TotpDisableResponse: {
            /** @enum {boolean} */
            disabled: true;
        };
        TotpEnrollResponse: {
            factor_id: string;
            otpauth_uri: string;
            secret: string;
        };
        TotpVerifyResponse: {
            /** @enum {boolean} */
            enabled: true;
            /** Format: date-time */
            mfa_verified_at: string;
            recovery_codes?: string[];
            token?: string;
            /** @enum {boolean} */
            verified: true;
        };
        TranslateContentRequest: {
            page_id: string;
            target_locale?: components["schemas"]["TranslationTargetLocale"];
            texts: string[];
        };
        TranslateContentResponse: {
            target_locale: components["schemas"]["TranslationTargetLocale"];
            translations: string[];
        };
        /** @enum {string|null} */
        TranslationFailureReason: "provider_unreachable" | "provider_timeout" | "provider_unauthorized" | "provider_rate_limited" | "provider_redirect_blocked" | "provider_http_error" | "provider_invalid_response" | "provider_tool_missing" | null;
        /** @enum {string} */
        TranslationProviderType: "libretranslate" | "openai_compatible" | "external_mcp";
        /** @enum {string} */
        TranslationTargetLocale: "en-US" | "vi-VN" | "zh-CN" | "zh-TW" | "ja-JP" | "ko-KR" | "fr-FR" | "de-DE" | "es-ES" | "pt-BR" | "it-IT" | "nl-NL" | "pl-PL" | "ru-RU" | "uk-UA" | "tr-TR" | "ar-SA" | "hi-IN" | "id-ID" | "th-TH";
        UnfurlRequest: {
            /** Format: uri */
            url: string;
        };
        UnfurlResponse: {
            content_type: string | null;
            description: string | null;
            favicon_url: string | null;
            /** Format: uri */
            final_url: string;
            image_url: string | null;
            oembed: components["schemas"]["OEmbedMetadata"] & (Record<string, never> | null);
            site_name: string | null;
            title: string | null;
            /** Format: uri */
            url: string;
        };
        UniqueIdPropertyConfig: {
            /** @default null */
            prefix: string | null;
        };
        UniqueIdPropertyValue: {
            number: number;
            prefix: string | null;
        };
        UpdateAutomationRuleRequest: {
            actions?: components["schemas"]["AutomationAction"][];
            actor_id?: string | null;
            description?: string;
            enabled?: boolean;
            name?: string;
            trigger?: components["schemas"]["AutomationTrigger"];
            workspace_id: string;
        };
        UpdateCollectionRequest: {
            actor_id?: string | null;
            default_template_id?: string | null;
            description?: string;
            icon_cover?: components["schemas"]["IconCover"];
            is_inline?: boolean;
            is_locked?: boolean;
            title?: string;
            workspace_id: string;
        };
        UpdateCollectionViewRequest: {
            actor_id?: string | null;
            after_view_id?: string | null;
            before_view_id?: string | null;
            default_template_id?: string | null;
            filter?: {
                [key: string]: unknown;
            };
            group_by?: {
                [key: string]: unknown;
            } | null;
            name?: string;
            properties_config?: unknown[];
            sorts?: unknown[];
            sub_group_by?: {
                [key: string]: unknown;
            } | null;
            type?: components["schemas"]["CollectionViewType"];
            view_settings?: {
                [key: string]: unknown;
            };
            workspace_id: string;
        };
        UpdateCommentMessageRequest: {
            attachments?: components["schemas"]["CommentAttachment"][];
            body: string;
            mentions?: string[];
            workspace_id: string;
        };
        UpdateCurrentUserProfileRequest: {
            avatar_url?: string | null;
            name?: string;
        };
        UpdateDatabaseRowRequest: {
            actor_id?: string | null;
            icon_cover?: components["schemas"]["IconCover"];
            is_locked?: boolean;
            page_settings?: components["schemas"]["PageSettings"];
            properties?: {
                [key: string]: unknown;
            };
            title?: string;
            workspace_id: string;
        };
        UpdateDependenciesConfigRequest: {
            actor_id?: string | null;
            date_property_id?: string | null;
            enabled?: boolean;
            shift_mode?: components["schemas"]["DependencyShiftMode"];
            workspace_id: string;
        };
        UpdateGeneralAccessRequest: {
            actor_id?: string | null;
            level?: components["schemas"]["PermissionLevel"];
            mode: components["schemas"]["GeneralAccessMode"];
            workspace_id: string;
        };
        UpdateHostDrScheduleRequest: {
            include_blobs?: boolean;
            nightly_backup_cron?: string;
            nightly_backup_enabled?: boolean;
            obsidian_mirror_cron?: string;
            obsidian_mirror_enabled?: boolean;
            obsidian_mirror_out_dir?: string | null;
            obsidian_mirror_workspace_id?: string | null;
            rclone_remote_id?: string | null;
            rclone_sync_enabled?: boolean;
            retention_days?: number;
        };
        UpdateInboxNotificationRequest: {
            is_archived?: boolean;
            is_read?: boolean;
            workspace_id: string;
        };
        UpdateInstanceSecurityConfigRequest: {
            controls?: components["schemas"]["SecurityControlOverrides"];
            local_only?: boolean;
            preset?: components["schemas"]["SecurityPreset"];
            reset_overrides?: boolean;
        };
        UpdateIntegrationRequest: {
            actor_id?: string | null;
            capabilities?: components["schemas"]["IntegrationCapabilities"];
            description?: string;
            /** Format: uri */
            icon_url?: string | null;
            is_active?: boolean;
            name?: string;
            redirect_uris?: string[];
            workspace_id: string;
        };
        UpdateNotificationPreferencesRequest: {
            comments?: boolean;
            desktop_enabled?: boolean;
            digest_cadence?: components["schemas"]["DigestCadence"];
            mentions?: boolean;
            page_updates?: boolean;
            reminders?: boolean;
            workspace_id: string;
        };
        UpdatePageLayoutRequest: {
            actor_id?: string | null;
            page_layout: components["schemas"]["PageLayoutConfig"];
            workspace_id: string;
        };
        UpdatePageRequest: {
            actor_id?: string | null;
            /** Format: date-time */
            archived_at?: string | null;
            icon_cover?: components["schemas"]["IconCover"];
            is_locked?: boolean;
            page_settings?: components["schemas"]["PageSettings"];
            restrict_access?: boolean;
            title?: string;
            workspace_id: string;
        };
        UpdatePropertyRequest: {
            actor_id?: string | null;
            after_property_id?: string | null;
            before_property_id?: string | null;
            config?: {
                [key: string]: unknown;
            };
            is_visible?: boolean;
            name?: string;
            workspace_id: string;
        };
        UpdateRagProviderConfigRequest: {
            egress_policy?: components["schemas"]["RagEgressPolicy"];
            embedding_api_key?: string | null;
            /** Format: uri */
            embedding_base_url?: string | null;
            embedding_dimensions?: number | null;
            embedding_mode?: components["schemas"]["RagEmbeddingProviderMode"];
            embedding_model?: string | null;
            enabled?: boolean;
            rerank_api_key?: string | null;
            /** Format: uri */
            rerank_base_url?: string | null;
            rerank_mode?: components["schemas"]["RagRerankProviderMode"];
            rerank_model?: string | null;
            vector_store_api_key?: string | null;
            vector_store_collection?: string | null;
            vector_store_kind?: components["schemas"]["RagVectorStoreKind"];
            /** Format: uri */
            vector_store_url?: string | null;
        };
        UpdateReminderRequest: {
            /** Format: date-time */
            remind_at?: string;
            status?: components["schemas"]["ReminderStatus"];
            title?: string;
            workspace_id: string;
        };
        UpdateRestrictAccessRequest: {
            actor_id?: string | null;
            restrict_access: boolean;
            workspace_id: string;
        };
        UpdateSsoProviderRequest: {
            actor_id?: string | null;
            default_role?: components["schemas"]["SsoDefaultRole"];
            enabled?: boolean;
            jit_provisioning?: boolean;
            name?: string;
            /** Format: uri */
            oidc_authorization_endpoint?: string | null;
            oidc_client_id?: string | null;
            oidc_client_secret?: string | null;
            /** Format: uri */
            oidc_issuer_url?: string | null;
            /** Format: uri */
            oidc_jwks_uri?: string | null;
            oidc_scopes?: string;
            /** Format: uri */
            oidc_token_endpoint?: string | null;
            /** Format: uri */
            oidc_userinfo_endpoint?: string | null;
            preset?: components["schemas"]["SsoPreset"];
            saml_clock_skew_seconds?: number;
            saml_idp_certificate_pem?: string | null;
            saml_idp_entity_id?: string | null;
            saml_metadata_xml?: string | null;
            saml_name_id_format?: string | null;
            saml_sp_entity_id?: string | null;
            /** Format: uri */
            saml_sso_url?: string | null;
            saml_want_assertions_signed?: boolean;
        };
        UpdateTasksConfigRequest: {
            actor_id?: string | null;
            assignee_property_id: string;
            /** @default null */
            due_date_property_id: string | null;
            status_property_id: string;
            workspace_id: string;
        };
        UpdateTeamspaceMemberRoleRequest: {
            actor_id?: string | null;
            /** @enum {string} */
            role: "owner" | "member";
            workspace_id: string;
        };
        UpdateTeamspaceRequest: {
            actor_id?: string | null;
            description?: string;
            icon?: string;
            is_default?: boolean;
            name?: string;
            security_policy?: components["schemas"]["TeamspaceSecurityPolicy"];
            visibility?: components["schemas"]["TeamspaceVisibility"];
            workspace_id: string;
        };
        UpdateTemplateRecurrenceRequest: {
            actor_id?: string | null;
            recurrence: components["schemas"]["TemplateRecurrence"];
            workspace_id: string;
        };
        UpdateWebhookSubscriptionRequest: {
            actor_id?: string;
            description?: string;
            events?: components["schemas"]["WebhookEventType"][];
            is_active?: boolean;
            /** Format: uri */
            url?: string;
            workspace_id: string;
        };
        UpdateWorkspaceGroupRequest: {
            actor_id?: string | null;
            description?: string;
            icon?: string;
            name?: string;
            workspace_id: string;
        };
        UpdateWorkspaceMemberRequest: {
            actor_id?: string | null;
            role: components["schemas"]["WorkspaceRole"];
            workspace_id: string;
        };
        UpdateWorkspaceRetentionPolicyRequest: {
            actor_id?: string | null;
            auto_purge_enabled?: boolean;
            trash_retention_days?: number | null;
        };
        UpdateWorkspaceSecurityPolicyRequest: {
            actor_id?: string | null;
            allowed_email_domains?: components["schemas"]["AllowedEmailDomain"][];
            control_overrides?: components["schemas"]["SecurityControlOverrides"];
            disable_duplicate_to_other_workspaces?: boolean;
            disable_export?: boolean;
            disable_guest_invites?: boolean;
            disable_public_page_sharing?: boolean;
            enforce_sso?: boolean;
            owner_break_glass_enabled?: boolean;
            reset_overrides?: boolean;
            security_preset?: components["schemas"]["SecurityPreset"] & (string | null);
        };
        UpdateWorkspaceTranslationConfigRequest: {
            api_key?: string | null;
            default_target_locale: components["schemas"]["TranslationTargetLocale"];
            enabled: boolean;
            /** Format: uri */
            endpoint_url: string;
            model_name?: string | null;
            provider_type: components["schemas"]["TranslationProviderType"];
        };
        UpsertGDriveConfigRequest: {
            /** Format: uri */
            api_base_url?: string | null;
            /** @default yesson-backups */
            backup_target_path: string;
            /** @default true */
            encrypt_with_crypt: boolean;
            /** @default root */
            folder_id: string;
            mode: components["schemas"]["GDriveAuthMode"];
            oauth_client_id?: string | null;
            /** Format: uri */
            oauth_token_url?: string | null;
            /** @default true */
            obsidian_mirror_enabled: boolean;
            /** @default yesson-obsidian-mirror */
            obsidian_mirror_path: string;
            /** @default gdrive */
            rclone_remote_name: string;
            /** @default yesson-blobs */
            rclone_s3_bucket: string;
            /** Format: uri */
            rclone_s3_endpoint?: string | null;
            secrets?: components["schemas"]["GDriveConfigSecretsInput"];
            /** @default true */
            sync_dr_remote: boolean;
            /** @default true */
            tier2_enabled: boolean;
            /** @default true */
            tier3_rclone_enabled: boolean;
            /** Format: uri */
            upload_base_url?: string | null;
        };
        UpsertPermissionRuleRequest: {
            actor_id?: string | null;
            block_id: string;
            keep_general_access?: boolean;
            level: components["schemas"]["PermissionLevel"];
            /** @default null */
            subject_id: string | null;
            subject_type: components["schemas"]["PermissionSubjectType"];
            workspace_id: string;
        };
        UpsertRcloneRemoteRequest: {
            bucket?: string;
            /** @default true */
            encrypt_with_crypt: boolean;
            /** Format: uri */
            endpoint?: string;
            folder_id?: string;
            host?: string;
            id?: string;
            name: string;
            region?: string;
            secrets?: components["schemas"]["RcloneRemoteSecretsInput"];
            target_path: string;
            type: components["schemas"]["RcloneRemoteType"];
            username?: string;
        };
        User: {
            avatar_url: string | null;
            /** Format: date-time */
            created_at: string;
            /** Format: email */
            email: string;
            email_verified: boolean;
            id: string;
            name: string;
            /** Format: date-time */
            updated_at: string;
        };
        /**
         * @default none
         * @enum {string}
         */
        UserInfoCapability: "none" | "no_email" | "with_email";
        /** @enum {string} */
        VerificationPreset: "90_days" | "custom" | "indefinite";
        /** @enum {string} */
        VerificationStatus: "verified" | "expired";
        VerifyPageRequest: {
            actor_id?: string | null;
            /** Format: date-time */
            expires_at?: string | null;
            owner_id: string;
            preset?: components["schemas"]["VerificationPreset"];
            workspace_id: string;
        };
        WebhookDelivery: {
            attempt_count: number;
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            delivered_at: string | null;
            duration_ms: number | null;
            entity_id: string;
            event_seq: string;
            event_type: components["schemas"]["WebhookEventType"];
            id: string;
            integration_app_id: string;
            last_error: string | null;
            last_http_status: number | null;
            last_response_preview: string | null;
            max_attempts: number;
            /** Format: date-time */
            next_attempt_at: string;
            payload: {
                [key: string]: unknown;
            };
            status: components["schemas"]["WebhookDeliveryStatus"];
            subscription_id: string;
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        WebhookDeliveryListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["WebhookDelivery"][];
        };
        /** @enum {string} */
        WebhookDeliveryStatus: "pending" | "retrying" | "succeeded" | "failed";
        /** @enum {string} */
        WebhookEventType: "page.created" | "page.updated" | "page.deleted" | "database.row.created" | "database.row.updated" | "comment.created";
        WebhookSubscription: {
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            description: string;
            events: components["schemas"]["WebhookEventType"][];
            id: string;
            integration_app_id: string;
            is_active: boolean;
            secret_prefix: string;
            /** Format: date-time */
            updated_at: string;
            url: string;
            workspace_id: string;
        };
        WebhookSubscriptionListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["WebhookSubscription"][];
        };
        /** @default null */
        WikiConfig: {
            enabled: boolean;
            /** @default null */
            owner_property_id: string | null;
            /** @default null */
            verification_property_id: string | null;
            /** @default null */
            verified_until_property_id: string | null;
        } | null;
        Workspace: {
            /** Format: date-time */
            created_at: string;
            id: string;
            name: string;
            slug: string;
            /** Format: date-time */
            updated_at: string;
        };
        WorkspaceAnalyticsResponse: {
            active_contributors: number;
            daily_trend: components["schemas"]["PageViewDailyPoint"][];
            days: number;
            expired_verifications: number;
            stale_pages: components["schemas"]["WorkspaceAnalyticsStalePage"][];
            top_pages: components["schemas"]["WorkspaceAnalyticsTopPage"][];
            total_pages: number;
            total_views: number;
            unique_viewers: number;
            verified_pages: number;
            workspace_id: string;
        };
        WorkspaceAnalyticsStalePage: {
            block_id: string;
            days_since_edit: number;
            icon: string | null;
            /** Format: date-time */
            last_edited_at: string;
            title: string;
            /** @enum {string|null} */
            verification_status: "verified" | "expired" | null;
        };
        WorkspaceAnalyticsTopPage: {
            block_id: string;
            icon: string | null;
            /** Format: date-time */
            last_edited_at: string | null;
            title: string;
            unique_viewers: number;
            /** @enum {string|null} */
            verification_status: "verified" | "expired" | null;
            views: number;
        };
        WorkspaceBootstrapAdminRequest: {
            bootstrap_token?: string;
        };
        WorkspaceBootstrapAdminResponse: {
            /** Format: date-time */
            bootstrapped_at: string;
            /** @enum {string} */
            role: "workspace_owner";
            user_id: string;
            workspace_id: string;
        };
        WorkspaceCustomEmoji: {
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            created_by_name: string | null;
            id: string;
            media_url: string;
            shortcode: components["schemas"]["EmojiShortcode"];
            workspace_id: string;
        };
        WorkspaceCustomEmojiListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["WorkspaceCustomEmoji"][];
        };
        WorkspaceGroup: {
            /** Format: date-time */
            created_at: string;
            created_by: string | null;
            description: string;
            icon: string;
            id: string;
            member_ids?: string[];
            name: string;
            /** Format: date-time */
            updated_at: string;
            workspace_id: string;
        };
        WorkspaceGroupListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["WorkspaceGroup"][];
        };
        WorkspaceGroupMember: {
            added_by: string | null;
            /** Format: date-time */
            created_at: string;
            group_id: string;
            user_id: string;
            workspace_id: string;
        };
        WorkspaceGroupMemberListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["WorkspaceGroupMember"][];
        };
        WorkspaceMember: {
            /** Format: date-time */
            created_at: string;
            /** @default null */
            external_id: string | null;
            id: string;
            invited_by: string | null;
            /** Format: date-time */
            joined_at: string;
            role: components["schemas"]["WorkspaceRole"];
            /** @default false */
            scim_managed: boolean;
            status?: components["schemas"]["WorkspaceMemberStatus"];
            /** Format: date-time */
            updated_at: string;
            user?: components["schemas"]["User"];
            user_id: string;
            workspace_id: string;
        };
        WorkspaceMemberListResponse: {
            /** @enum {string} */
            object: "list";
            results: components["schemas"]["WorkspaceMember"][];
        };
        /**
         * @default active
         * @enum {string}
         */
        WorkspaceMemberStatus: "active" | "suspended";
        WorkspaceRetentionPolicy: {
            auto_purge_enabled: boolean;
            /** Format: date-time */
            created_at: string | null;
            id: string | null;
            /** Format: date-time */
            last_purge_at: string | null;
            last_purge_count: number;
            trash_retention_days: number | null;
            /** Format: date-time */
            updated_at: string | null;
            updated_by: string | null;
            workspace_id: string;
        };
        /** @enum {string} */
        WorkspaceRole: "workspace_owner" | "membership_admin" | "member" | "guest";
        WorkspaceSecurityPolicy: {
            allowed_email_domains: components["schemas"]["AllowedEmailDomain"][];
            control_overrides?: components["schemas"]["SecurityControlOverrides"];
            /** Format: date-time */
            created_at: string;
            disable_duplicate_to_other_workspaces: boolean;
            disable_export: boolean;
            disable_guest_invites: boolean;
            disable_public_page_sharing: boolean;
            enforce_sso: boolean;
            id: string;
            owner_break_glass_enabled: boolean;
            security_preset?: components["schemas"]["SecurityPreset"] & (string | null);
            /** Format: date-time */
            updated_at: string;
            updated_by: string | null;
            workspace_id: string;
        };
        WorkspaceTranslationConfig: {
            default_target_locale: components["schemas"]["TranslationTargetLocale"];
            enabled: boolean;
            endpoint_url: string;
            has_api_key: boolean;
            model_name: string | null;
            provider_type: components["schemas"]["TranslationProviderType"];
            /** Format: date-time */
            updated_at: string | null;
            workspace_id: string;
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export type operations = Record<string, never>;
