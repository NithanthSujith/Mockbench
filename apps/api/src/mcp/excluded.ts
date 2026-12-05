// Registry endpoints that no MCP tool reaches, each with its reason. This list must equal
// AGENT-ACCESS §5.2 exactly (the coverage test checks it). Change both together, from the main session.
export const EXCLUDED: Readonly<Record<string, string>> = {
  'system.healthz': 'Infrastructure probe, not useful to an agent',
  'system.readyz': 'Infrastructure probe, not useful to an agent',
  'system.openapi': 'The tools replace it',
  'auth.register': 'Creates identities: human only',
  'auth.login': 'Credentials: human only. Agents use tokens',
  'auth.logout': 'Credentials: human only. Agents use tokens',
  'auth.changePassword': 'Credentials',
  'tokens.list': 'An agent must never mint or widen its own access',
  'tokens.create': 'An agent must never mint or widen its own access',
  'tokens.revoke': 'An agent must never mint or widen its own access',
  'members.add': 'Access control is a privilege change',
  'members.update': 'Access control is a privilege change',
  'members.remove': 'Access control is a privilege change',
  'workspaces.update': 'Ownership boundary',
  'workspaces.delete': 'Ownership boundary',
  'projects.delete': "Cascades versions, deployments and logs, and can't be undone. Done in the UI",
  'versions.delete': 'Destroys history and rollback targets',
}
