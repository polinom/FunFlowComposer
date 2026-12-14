#!/usr/bin/env node
import * as fs from 'node:fs'
import {join, resolve, basename} from 'node:path'
import {randomUUID} from 'node:crypto'
import {generate, runtime} from './models.mjs'

// Keep stdout machine-readable even when the engine writes diagnostic messages.
console.log = console.info = console.debug = console.error
import {arrange,midi,player} from './export.mjs'
const {handler, readNotes, files, wavInfo, mergeUpdates} = await import('../engine/dist/handler.mjs')
const root = resolve(process.env.FUNFLOW_PROJECTS || join(import.meta.dirname, '../projects'))
const read = path => JSON.parse(fs.readFileSync(path, 'utf8'))
const json = value => JSON.stringify(value, null, 2)
const revisions = folder => fs.readdirSync(folder).filter(f => /^\d+\.json$/.test(f)).map(f => parseInt(f)).sort((a,b)=>a-b)
const revisionFile = (dir, n) => join(dir, n + '.json')

function atomic(path, bytes, exclusive = false) {
    const tmp = path + '.' + randomUUID()
    fs.writeFileSync(tmp, bytes, {flag:'wx'})
    try {
        if (exclusive) fs.linkSync(tmp, path)
        else fs.renameSync(tmp, path)
    } finally {
        fs.rmSync(tmp, {force:true})
    }
}

function commit(dir, project, message) {
    const revision = project.revision + 1
    const next = {...project, revision, message, modified:new Date().toISOString()}
    try {
        atomic(revisionFile(dir, revision), json(next), true)
    } catch (error) {
        if (error.code === 'EEXIST') throw Error('Project changed. Read state before retrying.')
        throw error
    }
    return {revision, message}
}

async function run(action, name, options) {
    if (action === 'install') return (await import('../engine/dist/audio.mjs')).install(name)
    if (action === 'api') return (await handler({action, page:options.page ?? 0}))
    if (action === 'doctor') return {node:process.version, root, models:['score','singing'].map(kind=>{
        const home = runtime(kind)
        const weights = kind === 'score' ? 'models/YuE2-3B/model.safetensors' : 'models/model.pt'
        return {kind, home, installed:fs.existsSync(join(home,weights)) && fs.existsSync(join(home,'.venv/bin/python'))}
    }).concat((await import('../engine/dist/audio.mjs')).installedAudio())}
    fs.mkdirSync(root,{recursive:true})
    if (action === 'list') return fs.readdirSync(root,{withFileTypes:true})
        .filter(entry=>entry.isDirectory() && fs.existsSync(revisionFile(join(root,entry.name),1)))
        .map(entry=>({name:entry.name,revision:revisions(join(root,entry.name)).at(-1)}))
    if (!/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,99}$/.test(name || '')) throw Error('Use a simple project name beginning with a letter or digit')
    const dir = join(root,name)
    if (action === 'create') {
        fs.mkdirSync(dir,{recursive:true})
        const {state} = await handler({action})
        return commit(dir,{state, name, id:randomUUID(), created:new Date().toISOString(), revision:0, samples:[]},'Created')
    }
    const history = revisions(dir)
    const revision = history.at(-1)
    if (!revision) throw Error('Create this project first')
    if (options.expectedRevision !== undefined && options.expectedRevision !== revision) throw Error('Stale revision')
    const project = read(revisionFile(dir,revision))
    const {samples,id,created,modified} = project
    const base = {docUrl:'doc',name,samples,projectId:id,assetRoot:'assets',sampleUrls:{},resultUrl:'result'}
    files.set('doc',Buffer.from(project.state,'base64'))
    if (action === 'state') return {name,revision,id,samples,...await handler({...base,action:'describe'})}
    if (action === 'history') return history.map(n=>{
        const {modified,message}=read(revisionFile(dir,n))
        return {revision:n,modified,message}
    })
    if (action === 'restore') {
        if (!history.includes(options.revision)) throw Error('Unknown revision')
        return commit(dir,{...read(revisionFile(dir,options.revision)),revision},'Restored '+options.revision)
    }
    if (action === 'checkpoint') return commit(dir,project,options.message || 'Checkpoint')
    if (action === 'score') {
        const score = generate('score',options)
        const path = join(dir,'score-'+randomUUID()+'.json')
        atomic(path,json({...score,request:options}))
        return {path,...score}
    }
    if (action === 'sample' || action === 'sing') {
        const audio = action === 'sing' ? generate('singing',options).audio : fs.readFileSync(options.path)
        const uuid = randomUUID()
        const sample = {uuid, name:options.label || (action==='sing'?'Vocal':basename(options.path)), bpm:options.bpm ?? 0,...wavInfo(audio)}
        const path = join(dir,uuid+'.wav')
        atomic(path,audio)
        if (action==='sing') {
            const {notes,voice,bpm,seed,gainDb} = options
            atomic(join(dir,uuid+'.vocal.json'),json({notes,voice,bpm,seed,gainDb}))
        }
        project.samples.push(sample)
        return {...commit(dir,project,'Imported '+sample.name),sample,path}
    }
    if (action === 'arrange') {
        if (!/^score-[a-f0-9-]+\.json$/.test(options.file)) throw Error('Use the score filename in this project')
        options.code = arrange(read(join(dir,options.file)),options.bpm)
        options.message = 'Arranged '+options.file
        action = 'script'
    }
    if (action === 'script' || action === 'place' || action === 'notes') {
        const event = {...base,action}
        if (action === 'script') {
            event.code = options.code ?? fs.readFileSync(options.path,'utf8')
            event.dryRun = options.dryRun === true
        } else if (action === 'place') {
            const sample = samples.find(s=>s.uuid===options.sampleId)
            if (!sample) throw Error('Unknown sampleId')
            event.placement = {sample,positionBeats:options.positionBeats ?? 0,label:options.label,trackId:options.trackId}
        } else {
            event.groups=options.groups
            event.positionBeats=options.positionBeats ?? 0
        }
        const {update,...result} = await handler(event)
        if (!update) return {...result,revision}
        project.state = Buffer.from(mergeUpdates([files.get('doc'),Buffer.from(update,'base64')])).toString('base64')
        return {...result,...commit(dir,project,options.message || action)}
    }
    const out = join(dir,'render-'+revision)
    fs.mkdirSync(out,{recursive:true})
    const write = (filename,key) => {
        const path = join(out,filename)
        atomic(path,files.get(key))
        return path
    }
    if (['tempo','stems','transcribe'].includes(action)) {
        const {infer} = await import('../engine/dist/audio.mjs')
        const paths = {}
        const job = randomUUID()
        const result = await infer(action,fs.readFileSync(options.path),options.range ?? {},async (stem,bytes)=>{
            paths[stem]=join(out,job+'-'+stem+'.wav')
            atomic(paths[stem],bytes)
        })
        const report = join(out,job+'.json')
        atomic(report,json(result))
        return {report,paths,...result}
    }
    if (action === 'midi') {
        const {bytes,keys} = midi(await readNotes())
        const path = join(out,name+'.mid')
        atomic(path,bytes)
        return {revision,path,keys}
    }
    if (action === 'snapshot') {
        await handler({...base,action,putUrl:'snapshot',header:{snapshotId:randomUUID(),name,projectId:id,revision:String(revision)}})
        return {revision,path:write('graph.json','snapshot')}
    }
    for (const s of samples) files.set('assets/samples/'+s.uuid,fs.readFileSync(join(dir,s.uuid+'.wav')))
    if (action === 'bundle' || action === 'finish') {
        const result = await handler({...base,action:'bundle',meta:{name,created,modified},putUrl:'bundle'})
        if (result.status !== 'completed') throw Error(result.error)
        if (result.missing.length) throw Error('Missing assets: '+result.missing.join(', '))
        const path = write(name+'.odb','bundle')
        if (action === 'bundle') return {...result,revision,path}
        const preview = await render({},[])
        const page = join(out,'index.html')
        atomic(page,player(name,revision,preview))
        return {revision,path,page,preview,offer:[
            'Open the editable .odb in https://opendaw.studio/ ?',
            'Upload a private draft to openDAW Community via https://dev.opendaw.studio/ ?'
        ]}
    }
    async function render(range, audioUnitIds) {
        if (audioUnitIds.length>4) throw Error('Choose up to four stems')
        const key = audioUnitIds.length ? 'stems-'+randomUUID() : Object.keys(range).length ? 'excerpt-'+randomUUID() : 'mix'
        const wavUrls = audioUnitIds.length ? audioUnitIds.map((_,i)=>key+'-'+i) : [key]
        const result = await handler({...base,action:'render',jobId:randomUUID(),range,audioUnitIds,wavUrls})
        if (result.status !== 'completed') throw Error(result.error)
        const report = JSON.parse(files.get('result').toString())
        const paths = wavUrls.map(k=>write(k+'.wav',k))
        const analysis = write(key+'.json','result')
        return {revision,paths,analysis,from:report.fromSeconds,to:report.toSeconds,warnings:report.warnings,
            targets:report.targets.map(({windows,...summary})=>summary)}
    }
    if (action === 'render') return render(options.range ?? {}, options.audioUnitIds ?? [])
    throw Error('Unknown command: '+action)
}

try {
    const [action,name,arg] = process.argv.slice(2)
    const options = arg === '-' ? read(0) : arg?.startsWith('@') ? read(arg.slice(1)) : JSON.parse(arg || '{}')
    const result = await run(action,name,options)
    process.stdout.write(json(result)+'\n',()=>process.exit(0))
} catch(error) {
    console.error(error.message)
    process.exit(1)
}
