// Every MCP tool, in catalog order (AGENT-ACCESS §6).
import type { ToolDef } from '../tool'
import { authoringTools } from './authoring'
import { discoveryTools } from './discovery'
import { releaseTools } from './release'
import { whoami } from './whoami'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const tools: readonly ToolDef<any>[] = [
  whoami,
  ...discoveryTools,
  ...authoringTools,
  ...releaseTools,
]

/** The full catalog (AGENT-ACCESS §6, 36 tools). The coverage test compares `tools` with it. */
export const CATALOG = [
  // 6.1 Discovery
  'whoami',
  'list_workspaces',
  'list_members',
  'list_projects',
  'get_project_overview',
  'get_route',
  'get_case',
  'list_presets',
  'export_project',
  // 6.2 Projects and workspaces
  'create_project',
  'update_project',
  'import_project',
  'create_workspace',
  // 6.3 Routes and cases
  'create_route',
  'update_route',
  'duplicate_route',
  'delete_route',
  'create_case',
  'update_case',
  'set_default_case',
  'delete_case',
  // 6.4 Schemas and presets
  'infer_schema',
  'preview_schema',
  'preview_case',
  'create_preset',
  'update_preset',
  'delete_preset',
  // 6.5 Release
  'publish_version',
  'list_versions',
  'get_version',
  'diff_versions',
  'deploy_version',
  'list_deployments',
  'flush_cache',
  // 6.6 Testing
  'call_mock',
  'list_requests',
] as const
