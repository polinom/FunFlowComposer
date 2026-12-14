const project = await openDAW.getProject()
project.bpm = 128
project.duration = PPQN.Bar * 4
project.loop.enabled = false
const keys = project.addInstrumentUnit("Vaporisateur", {label:"Glass", volume:-11}, {
    attack:0.015, decay:0.3, sustain:0.19, release:0.28, cutoff:3200
})
keys.instrument.oscillators[0].waveform = 1
keys.addAudioEffect("Delay", {delay:13, feedback:0.28, wet:-14})
const phrase = keys.noteTracks[0].addRegion({duration:project.duration})
const chords = [[50,57,65,72],[46,53,62,69],[43,50,58,65],[45,52,60,67]]
for (const [bar, notes] of chords.entries()) {
    for (const [step,index] of [0,2,1,3,2,1,3,1].entries()) {
        phrase.addEvent({position:bar*PPQN.Bar+step*480, duration:390, pitch:notes[index], velocity:step%2 ? 0.56 : 0.8})
    }
}
return {instrument:keys.uuid}
