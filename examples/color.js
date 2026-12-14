const project = await openDAW.getProject()
const unit = project.instrumentUnits.find(u => u.label === 'Glass')
if (!unit) throw Error('Run loop.js first')
const fx = unit.addAudioEffect('Werkstatt')
fx.code = `// @label Velvet
// @param drive 0.32
// @param blend 0.6
class Processor {
    drive = 0.32
    blend = 0.6
    paramChanged(label, value) { this[label] = value }
    process(io, block) {
        const k = 1 + this.drive * 6
        for (let ch = 0; ch < 2; ch++) {
            for (let i = block.s0; i < block.s1; i++) {
                const dry = io.src[ch][i]
                const wet = Math.tanh(k * dry) / Math.sqrt(k)
                io.out[ch][i] = dry + this.blend * (wet - dry)
            }
        }
    }
}`
return fx.parameters.map(p=>p.label)
