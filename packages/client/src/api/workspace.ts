import {
  DiffSchema,
  FileChangeSchema,
  ListEnvelopeSchema,
  TreeNodeSchema,
  WorkspaceFileSchema,
  WorkspaceSchema,
  type Diff,
  type FileChange,
  type BindWorkspaceBody,
  type RevertBody,
  type TreeNode,
  type Workspace,
  type WorkspaceFile,
} from '@infinia/v2-protocol'

import {
  buildQuery,
  fetchResource,
  fetchVoid,
  type ApiContext,
  type PageParams,
  type RequestOptions,
} from './http.js'

/**
 * Workspace routes (S-15 路由表「工作区」域, 7 routes). One app-level root
 * binding; `path` query params are root-relative (R16).
 */

export interface ListTreeParams extends PageParams {
  /** Root-relative directory to list; omitted lists the root. */
  path?: string | undefined
  /** That session's effective root instead of the host binding (specs/projects R10). */
  sessionId?: string | undefined
}

export interface FilePathParams {
  /** Root-relative path of the file. */
  path: string
  /** That session's effective root instead of the host binding (specs/projects R10). */
  sessionId?: string | undefined
}

/** `sessionId` names the session whose effective root a change-list request reads. */
export interface ChangesParams extends PageParams {
  sessionId?: string | undefined
}

/** `GET /workspace` parameters: a session id resolves THAT session's effective root (specs/projects R10). */
export interface GetWorkspaceParams {
  /** Omitted = the host-level binding (original semantics, R10). */
  sessionId?: string | undefined
}

export function createWorkspaceApi(ctx: ApiContext) {
  return {
    /** GET /workspace — the binding, or the session-effective one via ?sessionId= (R10). */
    getWorkspace(params: GetWorkspaceParams = {}, options: RequestOptions = {}): Promise<Workspace> {
      return fetchResource(
        ctx,
        WorkspaceSchema,
        'GET',
        '/api/v1/workspace',
        { query: buildQuery({ sessionId: params.sessionId }) },
        options.signal,
      )
    },

    /** PUT /workspace — bind or rebind the root (R17). */
    bindWorkspace(body: BindWorkspaceBody, options: RequestOptions = {}): Promise<Workspace> {
      return fetchResource(ctx, WorkspaceSchema, 'PUT', '/api/v1/workspace', { body }, options.signal)
    },

    /** GET /workspace/tree — lazy per-directory listing. */
    listTree(
      params: ListTreeParams = {},
      options: RequestOptions = {},
    ): Promise<{ items: TreeNode[]; nextCursor: string | null }> {
      return fetchResource(
        ctx,
        ListEnvelopeSchema(TreeNodeSchema),
        'GET',
        '/api/v1/workspace/tree',
        {
          query: buildQuery({
            path: params.path,
            cursor: params.cursor,
            limit: params.limit,
            sessionId: params.sessionId,
          }),
        },
        options.signal,
      )
    },

    /** GET /workspace/file — preview payload (text/image/binary/too-large). */
    getFile(params: FilePathParams, options: RequestOptions = {}): Promise<WorkspaceFile> {
      return fetchResource(
        ctx,
        WorkspaceFileSchema,
        'GET',
        '/api/v1/workspace/file',
        { query: buildQuery({ path: params.path, sessionId: params.sessionId }) },
        options.signal,
      )
    },

    /** GET /workspace/changes — changes eligible for revert (R18). */
    listChanges(
      params: ChangesParams = {},
      options: RequestOptions = {},
    ): Promise<{ items: FileChange[]; nextCursor: string | null }> {
      return fetchResource(
        ctx,
        ListEnvelopeSchema(FileChangeSchema),
        'GET',
        '/api/v1/workspace/changes',
        { query: buildQuery({ cursor: params.cursor, limit: params.limit, sessionId: params.sessionId }) },
        options.signal,
      )
    },

    /** GET /workspace/diff — unified diff for one file. */
    getDiff(params: FilePathParams, options: RequestOptions = {}): Promise<Diff> {
      return fetchResource(
        ctx,
        DiffSchema,
        'GET',
        '/api/v1/workspace/diff',
        { query: buildQuery({ path: params.path, sessionId: params.sessionId }) },
        options.signal,
      )
    },

    /** POST /workspace/revert — omit `path` to revert everything (R18). */
    revertWorkspace(
      body: RevertBody,
      options: RequestOptions & { sessionId?: string | undefined } = {},
    ): Promise<void> {
      // `?sessionId=` scopes the revert to that session's project folder
      // (specs/projects R10); without it the host binding is reverted.
      const url = `/api/v1/workspace/revert${options.sessionId === undefined ? '' : `?sessionId=${encodeURIComponent(options.sessionId)}`}`
      return fetchVoid(ctx, 'POST', url, { body }, options.signal)
    },
  }
}

export type WorkspaceApi = ReturnType<typeof createWorkspaceApi>
