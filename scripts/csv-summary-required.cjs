'use strict'
const {strict:assert}=require('node:assert')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const ExcelJS=require('exceljs')
const {calculateCsvSummary,CSV_SIZE_LIMIT}=require('../src/main/agent/tools/csv-summary.ts')
const {buildOfficeArtifactEffectTarget,executeOfficeArtifactTool,reconcileOfficeArtifactEffectTarget}=require('../src/main/agent/tools/office-artifact.ts')
const definition={sheet:'Amounts',group_by:'区域',sum:'金额',filter_column:'保留',filter_value:'yes',total_label:'合计',headers:['分组','金额']}
const rows='\ufeff区域,金额,保留\r\n"西,区",0.10,yes\r\n"西,区",0.20,yes\r\n"东""区",9,no\r\n"东""区",-1.04,yes\r\n=AB4,1,yes\r\n'
async function test(){
  const {matched,scanned,rows:reported}=await calculateCsvSummary(definition,Buffer.from(rows))
  assert.equal(matched,4)
  assert.equal(scanned,5)
  const expected=[['分组','金额'],['西,区',0.3],['东"区',-1.04],['=AB4',1],['合计',0.26]]
  assert.deepEqual(reported,expected)
  const failures=[
    [{...definition,unknown:'ignore'},rows],
    [{...definition,group_by:'保留'},rows],
    [{...definition,sum:'区域'},rows],
    [{...definition,filter_value:undefined},rows],
    [{...definition,sum:'不存在'},rows],
    [{...definition,total_label:'=AB4'},rows],
    [{...definition,headers:['A']},rows],
    [{...definition,filter_value:'never'},rows],
    [definition,rows.replace('0.10','1e99')],
    [definition,rows.replace('0.10','')],
    [definition,rows.replace('0.10','1.2345678')],
    [definition,rows.replace('0.10','9999999999999999')],
    [definition,rows.replace('0.10','999999999999999.3')],
    [definition,rows.replace('区域','金额')],
    [definition,rows.replace('0.10,yes','0.10,yes,extra')],
    [definition,rows.replace('"西,区"','"invalid')],
    [definition,Buffer.alloc(CSV_SIZE_LIMIT+1)],
    [definition,Buffer.from([255,254,0,1])]
  ]
  for (const [n,[spec,data]] of failures.entries()) await assert.rejects(calculateCsvSummary(spec,Buffer.from(data)),undefined,'Invalid sample '+n)
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'eg-csv-'))
  const source=path.join(root,'data.csv')
  const file=path.join(root,'rollup.xlsx')
  const input={title:'分组汇总',path:'rollup.xlsx',source_refs:['data.csv'],csv_summary:definition}
  fs.writeFileSync(source,rows)
  const prepare=opts=>buildOfficeArtifactEffectTarget('create_spreadsheet',opts,root)
  await assert.rejects(prepare({...input,sheets:[{name:'X',rows:[['wrong']]}]}))
  await assert.rejects(prepare({...input,source_refs:[]}))
  await assert.rejects(prepare({...input,source_refs:['../outside.csv']}))
  const first=await prepare(input)
  fs.writeFileSync(source,rows.replace('0.20','0.21'))
  await assert.rejects(executeOfficeArtifactTool('create_spreadsheet',input,root,first))
  assert(!fs.existsSync(file))
  fs.writeFileSync(source,rows)
  const second=await prepare(input)
  const created=await executeOfficeArtifactTool('create_spreadsheet',input,root,second)
  assert.equal(created.sha256,second.expectedSha256)
  assert.deepEqual(created.csvVerification,{sheet:'Amounts',matched:4,scanned:5,cellsVerified:10,total:0.26})
  const workbook=new ExcelJS.Workbook()
  await workbook.xlsx.readFile(file)
  const sheet=workbook.getWorksheet('Amounts')
  const actual=[]
  sheet.eachRow(row=>actual.push(row.values.slice(1)))
  assert.deepEqual(actual,expected)
  assert.equal(sheet.getCell('A4').type,ExcelJS.ValueType.String)
  const proof=await reconcileOfficeArtifactEffectTarget(second)
  assert(proof)
  await assert.rejects(prepare(input))
  console.log(JSON.stringify({matched,scanned,invalid:failures.length,sourceDriftStopped:true,changedOutputRejected:true,
    reopened:true,precision:actual.at(-1)[1],formulaLikeGroupIsText:true,receipt:proof.status??proof.kind,sha256:created.sha256}))
}
test().catch(e=>{console.error(e);process.exitCode=1})
