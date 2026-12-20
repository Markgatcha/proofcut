import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

// Only the controller sets the run directory and tool path. The model receives
// region IDs and times, never an arbitrary command, path or destination.
function invoke(action, args) {
  if (!process.env.PROOFCUT_ROOT || !process.env.PROOFCUT_RUN) {
    throw new Error('Start ProofCut through the project CLI')
  }
  const result = execFileSync(process.execPath, [
    join(process.env.PROOFCUT_ROOT, 'lib', 'agent-tool.mjs'), action
  ], {
    input: JSON.stringify(args), encoding: 'utf8', timeout: 300_000, windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  const details = JSON.parse(result)
  return { content: [{ type: 'text', text: JSON.stringify(details) }], details }
}

const id = { type: 'string', pattern: '^R[1-9][0-9]?$' }
export default {
  id: 'proofcut',
  name: 'ProofCut',
  register(api) {
    api.registerTool({
      name: 'proofcut_preflight',
      description: 'Check the OpenShell editor policy and stage the clip. For the bundled fictional sample only, verify that OpenShell blocks a raw upload. Call this first.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      async execute() { return invoke('preflight', {}) }
    })
    api.registerTool({
      name: 'proofcut_scan',
      description: 'Scan every frame of the staged clip in NVIDIA OpenShell. Returns region IDs, categories and durations.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      async execute() { return invoke('scan', {}) }
    })
    api.registerTool({
      name: 'proofcut_render',
      description: 'Render the chosen masks in OpenShell. Supply maskIds and one spotlight ID for the human reviewer. This stops at review.',
      parameters: {
        type: 'object',
        properties: {
          maskIds: { type: 'array', items: id, minItems: 1, uniqueItems: true },
          spotlight: id
        },
        required: ['maskIds', 'spotlight'], additionalProperties: false
      },
      async execute(_callId, args) { return invoke('render', args) }
    })
  }
}
