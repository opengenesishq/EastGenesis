import { parseString } from '@fast-csv/parse'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import type { OfficeSourceSnapshot } from '../../../shared/types'

export const CSV_SIZE_LIMIT = 2 * 1024 * 1024
export const CSV_SUMMARY_SCHEMA = {
  type:'object', additionalProperties:false,
  properties: {
    sheet:{type:'string',description:'工作表名称'},
    group_by:{type:'string',description:'分组字段的原始列名，对应第一列'},
    sum:{type:'string',description:'求和字段的原始列名，对应第二列'},
    filter_column:{type:'string',description:'筛选字段的原始列名'},
    filter_value:{type:'string',description:'只保留此筛选值'},
    headers:{type:'array',items:{type:'string'},minItems:2,maxItems:2,description:'Excel 的两列标题'},
    total_label:{type:'string',description:'如需总计行，填入总计行的名称'}
  },
  required:['sheet','group_by','sum']
}

function text(v:unknown,name:string,limit=128):string {
  if(typeof v!=='string'||!v.trim()||v.length>limit||/[\p{Cc}\p{Cf}]/u.test(v))throw Error('CSV 汇总字段无效 '+name)
  return v.trim()
}
const scale=1_000_000n
function decimal(value:string):bigint {
  const match=/^([+-]?)(\d{1,15})(?:\.(\d{1,6}))?$/.exec(value.trim())
  if(!match)throw Error('汇总只接受十进制数字，最多 6 位小数。请核对源数据。')
  return (match[1]==='-'?-1n:1n)*(BigInt(match[2])*scale+BigInt((match[3]||'').padEnd(6,'0')))
}
function toCell(n:bigint):number{
  const abs=n<0n?-n:n
  const digits=abs.toString().replace(/0+$/,'')
  if(digits.length>15 || abs>=1_000_000_000_000_000n*scale)throw Error('汇总超过 Excel 可精确表示的数值范围。')
  const str=String(abs/scale)+'.'+String(abs%scale).padStart(6,'0')
  const cell=Number((n<0n?'-':'')+str)
  if(decimal(cell.toFixed(6))!==n)throw Error('汇总精度无法可靠保存在 Excel 中。')
  return cell
}
export type CsvSummarySheet={name:string;rows:(number|string)[][];matched:number;scanned:number}
export async function calculateCsvSummary(raw:unknown, bytes:Buffer):Promise<CsvSummarySheet>{
  if(!bytes.length||bytes.length>CSV_SIZE_LIMIT)throw Error('CSV 文件为空或大于 2 MiB。')
  if(!raw || Array.isArray(raw)||typeof raw!=='object')throw Error('请提供 csv_summary 汇总规则。')
  const config=raw as Record<string,unknown>
  if(Object.keys(config).some(k=>!Object.hasOwn(CSV_SUMMARY_SCHEMA.properties,k)))throw Error('CSV 汇总规则含未知字段。')
  const name=text(config.sheet,'sheet',31)
  if(/[\\/?*:\[\]]/.test(name))throw Error('请检查工作表名称。')
  const group=text(config.group_by,'group_by')
  const amount=text(config.sum,'sum')
  if(group===amount)throw Error('分组与求和列不能相同。')
  const filter=config.filter_column!==undefined||config.filter_value!==undefined
  const filterColumn=filter?text(config.filter_column,'filter_column'):''
  if(filter && filterColumn===group)throw Error('筛选列只能保留一个值，请选择另一个分组列。')
  const equals=filter?text(config.filter_value,'filter_value'):''
  const headers=config.headers??[group,amount]
  if(!Array.isArray(headers)||headers.length!==2)throw Error('请输入两列标题。')
  const labels=headers.map(h=>text(h,'headers'))
  const total=config.total_label!==undefined?text(config.total_label,'total_label'):undefined
  const decoded=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  if(decoded.includes('\0'))throw Error('CSV 文件含空字符。')
  const byGroup=new Map<string,bigint>()
  let matched=0,scanned=0,sum=0n
  await new Promise<void>((resolve,reject)=>{
    let columns:string[]|undefined
    let key=0,value=0,where=0
    const source=parseString(decoded,{headers:false,ignoreEmpty:true})
    source.once('error',()=>reject(Error('CSV 格式不正确。请核对列数、分隔符和引号。')))
    source.on('data',(fields:string[])=>{
      try{
        if(!columns){
          columns=fields.map(s=>text(s,'CSV 表头'))
          if(columns.length>128||new Set(columns).size!==columns.length)throw Error('CSV 列名重复或超过 128 列。')
          key=columns.indexOf(group)
          value=columns.indexOf(amount)
          where=columns.indexOf(filterColumn)
          if(key<0||value<0||(filter&&where<0))throw Error('找不到 CSV 汇总列，请核对原始表头和大小写。')
          return
        }
        if(++scanned>50000||fields.length!==columns.length)throw Error('CSV 行数超过 50000 或列数不一致。')
        if(filter&&fields[where].trim()!==equals)return
        const label=text(fields[key],'分组值',512)
        if(total && label===total)throw Error('分组值与总计名称重复。')
        const valueScaled=decimal(fields[value])
        matched++
        byGroup.set(label,(byGroup.get(label)??0n)+valueScaled)
        sum+=valueScaled
      } catch(error){source.destroy();reject(error)}
    })
    source.once('end',()=>resolve())
  })
  if(!matched)throw Error('没有符合条件的数据行，不生成可能误导的零值汇总。')
  const rows:(string|number)[][]=[labels]
  for(const [label,value] of byGroup)rows.push([label,toCell(value)])
  if(total)rows.push([total,toCell(sum)])
  return {name,rows,matched,scanned}
}

export async function summaryFromSnapshot(config:unknown,sources:OfficeSourceSnapshot[]):Promise<CsvSummarySheet>{
  if(sources.length!==1 || extname(sources[0].path).toLowerCase()!=='.csv' || sources[0].bytes>CSV_SIZE_LIMIT)
    throw Error('请在 source_refs 指定一个不超过 2 MiB 的 UTF-8 CSV 文件。')
  const [source]=sources
  const bytes=await readFile(source.path)
  if(source.sha256!=='sha256:'+createHash('sha256').update(bytes).digest('hex'))throw Error('汇总期间源文件发生变化。')
  return calculateCsvSummary(config,bytes)
}
