import {spawnSync} from 'node:child_process'
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {homedir, tmpdir} from 'node:os'
import {join} from 'node:path'
import {parseAbc} from '../engine/dist/score.mjs'

export function runtime(kind) {
    return process.env['FUNFLOW_' + kind.toUpperCase() + '_HOME'] || join(homedir(), '.funflow', kind)
}

export function generate(kind, input) {
    const home = runtime(kind)
    const python = join(home, '.venv/bin/python')
    if (!existsSync(python)) throw Error('Run bash workers/' + kind + '/setup.sh first')
    const scratch = mkdtempSync(join(tmpdir(), 'funflow-'))
    try {
        const output = join(scratch, 'vocal.wav')
        const args = ['-u', join(import.meta.dirname, '../workers', kind, 'server.py'), '--runtime', home]
        if (kind === 'singing') {
            const device = process.env.FUNFLOW_DEVICE || (process.platform === 'darwin' ? 'mps' : 'cpu')
            args.push('--device', device)
            if (device !== 'mps') args.push('--no-hybrid')
        }
        const result = spawnSync(python, args, {
            cwd: scratch, encoding: 'utf8', timeout: 1800000, maxBuffer: 16 * 1024 ** 2,
            input: JSON.stringify({...input, output}) + '\n',
            env: {...process.env, HF_HUB_OFFLINE:'1', HF_HUB_DISABLE_TELEMETRY:'1', NLTK_DATA:join(home,'nltk')}
        })
        if (result.error) throw result.error
        if (result.status !== 0) throw Error(result.stderr.slice(-1800))
        const reply = JSON.parse(result.stdout.trim().split('\n').at(-1))
        if (reply.event !== 'done') throw Error(reply.error || 'Model returned no result')
        if (kind === 'score') return {...reply, ...parseAbc(reply.abc)}
        return {...reply, audio: readFileSync(output)}
    } finally {
        rmSync(scratch, {recursive:true, force:true})
    }
}
