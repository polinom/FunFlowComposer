import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, symlinkSync} from 'node:fs'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
const root=resolve(import.meta.dirname,'..')
const run=(cmd,args)=>execFileSync(cmd,args,{cwd:root,stdio:'inherit'})
const options = process.argv.slice(2)
if(options.some(o=>!['--skill','--models'].includes(o))) throw Error('Options: --skill --models')
if(!existsSync(join(root,'node_modules/.package-lock.json'))) run('npm',['ci','--no-audit','--no-fund'])
run(process.execPath,['engine/build.mjs'])
if(options.includes('--skill')){
    const folder=join(process.env.CODEX_HOME||join(homedir(),'.codex'),'skills')
    mkdirSync(folder,{recursive:true})
    const link=join(folder,'funflow')
    if(!existsSync(link)) symlinkSync(join(root,'.agents/skills/funflow'),link,'dir')
    else console.error('Keeping existing skill at '+link)
}
if(options.includes('--models')){
    for(const kind of ['score','singing']) run('bash',['workers/'+kind+'/setup.sh'])
    for(const kind of ['tempo','transcribe','stems']) run(process.execPath,['cli/main.mjs','install',kind])
}
run(process.execPath,['cli/main.mjs','doctor'])
console.log('MCP client configuration (use a long tool timeout for models)')
console.log(JSON.stringify({mcpServers:{'funflow':{command:process.execPath,args:[join(root,'cli/mcp.mjs')]}}},null,2))
