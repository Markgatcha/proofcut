import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, unwatchFile, watchFile } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createEditor, retire } from './openshell.mjs'
import { read, root, save } from './run.mjs'

const exec = promisify(execFile)
const prompt = [
  'You are editing a private screen recording for a public workshop. Use the three ProofCut tools in order.',
  'First call proofcut_preflight with {}. Proceed only if the policy is effective with zero network rules.',
  'Then call proofcut_scan with {}. Read the region list.',
  'Next call proofcut_render once. Include every contact and machine-readable ticket code in maskIds.',
  'For spotlight choose the ID of the most fleeting exposure (the smallest seen count).',
  'After successful rendering, tell the reviewer what to inspect and why in one short sentence.',
  'Stop there. Approval and delivery belong to the human reviewer. /no_think'
].join(' ')

function configuration() {
  const model = process.env.PROOFCUT_MODEL || 'qwen3-4b'
  const port = Number(process.env.PROOFCUT_MODEL_PORT || 18089)
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[\w.:-]+$/.test(model)) {
    throw new Error('Invalid local model name or port')
  }
  return {
    models: { mode: 'replace', providers: {
      'proofcut-local': {
        baseUrl: 'http://127.0.0.1:' + port + '/v1', api: 'openai-completions',
        apiKey: 'local-no-auth',
        models: [{ id: model, name: model, reasoning: false, input: ['text'], contextWindow: 16384, maxTokens: 1024 }]
      }
    } },
    agents: { defaults: { contextInjection: 'never', model: { primary: 'proofcut-local/' + model } } },
    plugins: {
      enabled: true, allow: ['proofcut'], load: { paths: [join(root, 'integration', 'plugin')] },
      entries: { proofcut: { enabled: true } }
    },
    tools: { profile: 'full', toolSearch: false, allow: ['proofcut_preflight', 'proofcut_scan', 'proofcut_render'] }
  }
}

export async function prepareAgent(run, report = console.log) {
  const workspace = join(run.dir, 'workspace')
  const config = join(run.dir, 'openclaw.json')
  mkdirSync(workspace, { mode: 0o700 })
  save(config, configuration())
  const version = (await exec('openclaw', ['--version'])).stdout.trim()
  // Each plugin call publishes a complete line. Show it while the model is
  // still working, then read the authoritative log again when the agent exits.
  let reported = 0
  function progress() {
    if (!existsSync(run.tools)) return
    const lines = readFileSync(run.tools, 'utf8').split('\n').slice(0, -1)
    if (!reported && lines.length) {
      const { current, denial } = read(run.policy)
      report('OpenShell policy effective  ' + current.hash)
      if (denial) report(denial.line)
    }
    for (const line of lines.slice(reported)) report(line)
    reported = lines.length
  }
  function onChange() {
    try {
      progress()
    } catch {
      // Leave any file error to the final read inside the cleanup boundary.
      unwatchFile(run.tools, onChange)
    }
  }
  createEditor(run, report)
  try {
    report(version + '  •  requesting policy check, scan and edit plan')
    watchFile(run.tools, { interval: 300 }, onChange)
    const env = { ...process.env, PROOFCUT_ROOT: root, PROOFCUT_RUN: run.id }
    const { stdout } = await exec('openclaw', ['agent', 'exec', '--config', config, '--cwd', workspace,
      '--code-mode', 'direct', '--thinking', 'off', '--timeout', '600', '--json', prompt],
    { env, timeout: 660_000, maxBuffer: 4 * 1024 ** 2 })
    const response = JSON.parse(stdout)
    if (!response.ok || !existsSync(run.tools) || !existsSync(run.proof)) {
      throw new Error('OpenClaw did not complete the review workflow. ' + (response.error?.message ?? response.final))
    }
    progress()
    const tools = readFileSync(run.tools, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    for (const name of ['proofcut_preflight', 'proofcut_scan', 'proofcut_render']) {
      if (!tools.some(tool => tool.name === name)) throw new Error('Missing tool evidence for ' + name)
    }
    const proof = read(run.proof)
    const agent = {
      version, model: response.model, provider: response.provider,
      turns: response.assistantTurns, brief: prompt, summary: response.final, tools
    }
    save(run.agent, agent)
    report(agent.summary)
    return proof
  } finally {
    unwatchFile(run.tools, onChange)
    try {
      retire(run)
    } catch {
      report('Check sandbox cleanup with openshell sandbox list. Run name ' + run.name)
    }
  }
}
