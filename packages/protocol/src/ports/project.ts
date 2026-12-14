/**
 * Project store port (specs/projects 依赖与端口): the persisted project
 * records, implemented by the storage adapter over the KV half of the store
 * under the `projects/` prefix — no new SQL table. Ports carry no I/O;
 * adapters provide it.
 */

/** The persisted project record (specs/projects 模型; HTTP shape `ProjectSchema`). */
export interface ProjectRecord {
  id: string
  name: string
  directory: string
  createdAt: string
  updatedAt: string
}

export interface ProjectStorePort {
  /** Every project, in storage order (the service applies the R5 ordering). */
  list(): Promise<ProjectRecord[]>

  /** The project with `projectId`, or `null` when absent. */
  get(projectId: string): Promise<ProjectRecord | null>

  /** The project bound to `directory`, or `null` (R2 uniqueness probe). */
  getByDirectory(directory: string): Promise<ProjectRecord | null>

  /** Persist a new project record. */
  create(project: ProjectRecord): Promise<void>

  /** Replace the stored record (rename per R6; `updatedAt` rides along). */
  update(project: ProjectRecord): Promise<void>

  /** Drop the project record; unknown ids are a no-op. */
  delete(projectId: string): Promise<void>
}
