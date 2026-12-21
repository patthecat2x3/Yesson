// AUTO-GENERATED from @yesson/contracts buildOpenApiDocument() — DO NOT EDIT DIRECTLY.
// Regenerate with: pnpm --filter @yesson/sdk generate
export interface paths {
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
            role?: components["schemas"]["TeamspaceMemberRole"] & unknown;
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
            role?: components["schemas"]["WorkspaceRole"] & unknown;
            user_id: string;
            workspace_id: string;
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
        AuthSessionInfo: {
            /** Format: date-time */
            expires_at: string;
            id: string;
            user_id: string;
        };
        AuthSessionResponse: {
            session: components["schemas"]["AuthSessionInfo"];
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
            aggregation?: components["schemas"]["ChartAggregationFn"] & unknown;
            date_bucket?: components["schemas"]["ChartDateBucket"] & unknown;
            filter?: components["schemas"]["DatabaseFilter"] & (Record<string, never> | null);
            group_by_property_id?: string | null;
            /** Format: date-time */
            now?: string;
            /** @default false */
            omit_zero_values: boolean;
            sort_by?: components["schemas"]["ChartSortBy"] & unknown;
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
        CreateCollectionRequest: {
            actor_id?: string | null;
            /** @default Table */
            default_view_name: string;
            default_view_type?: components["schemas"]["CollectionViewType"] & unknown;
            /** @default  */
            description: string;
            icon_cover?: components["schemas"]["IconCover"] & unknown;
            /** @default false */
            is_inline: boolean;
            parent_id?: string | null;
            /** @default [] */
            properties: components["schemas"]["InitialPropertyInput"][];
            teamspace_id?: string | null;
            /** @default Untitled Database */
            title: string;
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
            type?: components["schemas"]["CollectionViewType"] & unknown;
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
            anchor_type?: components["schemas"]["CommentAnchorType"] & unknown;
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
            icon_cover?: components["schemas"]["IconCover"] & unknown;
            page_settings?: components["schemas"]["PageSettings"] & unknown;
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
            permission_level?: components["schemas"]["PermissionLevel"] & unknown;
            workspace_id: string;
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
            capabilities?: components["schemas"]["IntegrationCapabilities"] & unknown;
            /** @default  */
            description: string;
            /** Format: uri */
            icon_url?: string | null;
            kind?: components["schemas"]["IntegrationKind"] & unknown;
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
            icon_cover?: components["schemas"]["IconCover"] & unknown;
            page_settings?: components["schemas"]["PageSettings"] & unknown;
            parent_id?: string | null;
            teamspace_id?: string | null;
            /** @default  */
            title: string;
            type?: components["schemas"]["BlockType"] & unknown;
            workspace_id: string;
        };
        CreateReminderRequest: {
            block_uuid?: string | null;
            page_id: string;
            /** Format: date-time */
            remind_at: string;
            /** @default  */
            title: string;
            user_id: string;
            workspace_id: string;
        };
        CreateSnapshotRequest: {
            actor_id?: string | null;
            title?: string;
            workspace_id: string;
        };
        CreateTeamspaceRequest: {
            actor_id?: string | null;
            /** @default  */
            description: string;
            /** @default 🏛️ */
            icon: string;
            /** @default false */
            is_default: boolean;
            name: string;
            visibility?: components["schemas"]["TeamspaceVisibility"] & unknown;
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
            editorMode?: components["schemas"]["CustomViewEditorMode"] & unknown;
            /** @default 480 */
            height: number;
            /** @default  */
            html: string;
            templateId?: components["schemas"]["CustomViewTemplateId"] & unknown;
            /** @default Status Matrix */
            templateLabel: string;
        };
        /** @enum {string} */
        CustomViewEditorMode: "preview" | "code" | "split";
        /** @enum {string} */
        CustomViewTemplateId: "blank" | "status_matrix" | "priority_scorecard" | "compact_asset_grid";
        DashboardChartWidgetConfig: {
            aggregation?: components["schemas"]["ChartAggregationFn"] & unknown;
            chart_type?: components["schemas"]["ChartType"] & unknown;
            date_bucket?: components["schemas"]["ChartDateBucket"] & unknown;
            filter?: components["schemas"]["DatabaseFilter"] & (Record<string, never> | null);
            /** @default null */
            group_by_property_id: string | null;
            /** @default false */
            omit_zero_values: boolean;
            palette?: components["schemas"]["ChartColorPalette"] & unknown;
            /** @default false */
            show_data_labels: boolean;
            /** @default true */
            show_legend: boolean;
            sort_by?: components["schemas"]["ChartSortBy"] & unknown;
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
            accent_color?: components["schemas"]["PropertyOptionColor"] & unknown;
            aggregation?: components["schemas"]["DashboardKpiAggregation"] & unknown;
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
            view_type?: components["schemas"]["DashboardEmbeddedViewType"] & unknown;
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
        DuplicatePageRequest: {
            actor_id?: string | null;
            parent_id?: string | null;
            title?: string;
            workspace_id: string;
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
            page_id?: string | null;
            workspace_id: string;
        };
        ExecuteButtonPropertyRequest: {
            actor_id?: string | null;
            workspace_id: string;
        };
        ExportMirrorRequest: {
            out_dir: string;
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
            direction?: components["schemas"]["GraphDirection"] & unknown;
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
        MarkdownVaultFileInput: {
            content_base64: string;
            path: string;
        };
        MetaResponse: {
            api_version: string;
            capabilities: {
                jobs: boolean;
                openapi: boolean;
                realtime: boolean;
            };
            /** @enum {string} */
            name: "Yesson";
            node_version: string;
            /** @enum {string} */
            storage_driver: "local-fs" | "s3";
            version: string;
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
        NotificationKind: "reminder" | "mention" | "comment_reply" | "suggestion" | "page_update";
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
            annotations?: components["schemas"]["NotionAnnotations"];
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
            is_favorite?: boolean;
            show_backlinks?: boolean;
            show_toc?: boolean;
            small_text?: boolean;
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
        /** @description Group or nested sub-group bucket with matched row IDs and count */
        QueryGroupBucket: Record<string, never>;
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
        SearchMatchSource: "title" | "content" | "both";
        SearchQuery: {
            created_by?: string | null;
            /** Format: date-time */
            date_from?: string | null;
            /** Format: date-time */
            date_to?: string | null;
            in_page_id?: string | null;
            /** @default 20 */
            limit: number;
            /** @default 0 */
            offset: number;
            /** @default  */
            query: string;
            sort?: components["schemas"]["SearchSort"] & unknown;
            teamspace_id?: string | null;
            /** @default false */
            title_only: boolean;
            workspace_id: string;
        };
        SearchResponse: {
            engine: string;
            items: components["schemas"]["SearchResultItem"][];
            query: string;
            total: number;
        };
        SearchResultItem: {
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
            teamspace_id: string | null;
            title: string;
            /** Format: date-time */
            updated_at: string;
        };
        /** @enum {string} */
        SearchSort: "relevance" | "edited_desc" | "edited_asc" | "created_desc" | "created_asc";
        SelectOption: {
            color?: components["schemas"]["PropertyOptionColor"] & unknown;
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
            secret?: string | null;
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
            /** Format: email */
            email: string;
            password: string;
        };
        SignUpEmailRequest: {
            /** Format: uri */
            avatar_url?: string | null;
            /** Format: email */
            email: string;
            name: string;
            password: string;
        };
        /**
         * @default ascending
         * @enum {string}
         */
        SortDirection: "ascending" | "descending";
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
        StatusGroup: {
            color?: components["schemas"]["PropertyOptionColor"] & unknown;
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
            description: string;
            icon: string;
            id: string;
            is_default: boolean;
            name: string;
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
        /** @enum {string} */
        TeamspaceMemberRole: "owner" | "member";
        TeamspaceMutationWorkspaceBody: {
            actor_id?: string | null;
            workspace_id: string;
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
        UpdateInboxNotificationRequest: {
            is_archived?: boolean;
            is_read?: boolean;
            workspace_id: string;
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
        UpdatePageLayoutRequest: {
            actor_id?: string | null;
            page_layout: components["schemas"]["PageLayoutConfig"] & Record<string, never>;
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
        UpdateTasksConfigRequest: {
            actor_id?: string | null;
            assignee_property_id: string;
            /** @default null */
            due_date_property_id: string | null;
            status_property_id: string;
            workspace_id: string;
        };
        UpdateTeamspaceRequest: {
            actor_id?: string | null;
            description?: string;
            icon?: string;
            is_default?: boolean;
            name?: string;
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
        UpsertPermissionRuleRequest: {
            actor_id?: string | null;
            block_id: string;
            level: components["schemas"]["PermissionLevel"];
            /** @default null */
            subject_id: string | null;
            subject_type: components["schemas"]["PermissionSubjectType"];
            workspace_id: string;
        };
        User: {
            /** Format: uri */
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
            id: string;
            invited_by: string | null;
            /** Format: date-time */
            joined_at: string;
            role: components["schemas"]["WorkspaceRole"];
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
        /** @enum {string} */
        WorkspaceRole: "workspace_owner" | "membership_admin" | "member" | "guest";
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export type operations = Record<string, never>;
