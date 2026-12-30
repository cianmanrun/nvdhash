import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// 独立审核的七个寄存器。不要把目标机器自报的测量值变成信任基线。
const names=['MRTD','MRCONFIGID','MROWNER','MROWNERCONFIG','RTMR0','RTMR1','RTMR2']
if (process.argv.length!==3) throw Error('Supply one approved text file with '+names.join(', ')+'.')
const rows=readFileSync(process.argv[2],'utf8').trim().split(/\r?\n/)
if (rows.length!==names.length || rows.some((row,i)=>!new RegExp('^'+names[i]+'=[a-f0-9]{96}$').test(row)) ||
    /^MRTD=0+$/.test(rows[0])) throw Error('Expected seven NAME=hex lines in this order: '+names.join(', '))
console.log(createHash('sha256').update(Buffer.from(rows.map(row=>row.split('=')[1]).join(''),'hex')).digest('hex'))
