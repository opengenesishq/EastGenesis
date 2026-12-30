"""Build a review-only patch against the pinned grant1 panel in our temporary clone."""
import difflib, hashlib, json, os
from pathlib import Path
root=Path(__file__).resolve().parent
work=Path(os.environ['TEMP'])/'eg4-seed1-build'
rel='src/renderer/src/components/desktop-assist/DesktopAssistPanel.tsx'
source=work/rel
def sha(b):return hashlib.sha256(b).hexdigest()
meta=json.loads((root/'source.json').read_text('utf-8'))
assert sha(source.read_bytes())==meta['changed'][rel]
before=after=source.read_text('utf-8')
def edit(old,new):
    global after
    assert after.count(old)==1,old
    after=after.replace(old,new)
edit('  const [view,setView]=useState<DesktopObservation>()',
     '  const [refreshNeeded,setRefreshNeeded]=useState(false)\n  const [view,setView]=useState<DesktopObservation>()')
edit("  const [text,setText]=useState('')","""  const [text,setText]=useState('')
  // A generated one-step command must never replace the user's draft.
  const instruction=single ? single.instruction : text""")
edit('view,expired,point,pins,text,settings.language','view,expired,point,pins,instruction,settings.language')
edit("        setWarning(e instanceof Error?", """        // A cancelled first preview can discard the main-process picker.
        // Its old keys cannot be offered as safe choices after a failed read.
        if(label==='list' || (label==='observe' && !view)){
          setTargets([]);setRefreshNeeded(true)
        }
        setWarning(e instanceof Error?""")
edit("if(single){setSingle(undefined);setText('');setMode('guide')}","if(single){setSingle(undefined);setMode('guide')}")
edit("    setQuery('');setView(undefined);setTargets([]);resetPins();setReviewed(false)",
     "    if(view)setQuery('')\n    setView(undefined);setTargets([]);resetPins();setReviewed(false)")
edit("    if (current()) setTargets(choices)","    if (current()) {setTargets(choices);setRefreshNeeded(false)}")
edit("    setReviewed(false);resetPins();setQuery('');setOnlyChanges(false)",
     "    setReviewed(false);resetPins();setOnlyChanges(false)\n    if(view)setQuery('')")
edit("        setView(observation)\n        if (expired)","        setQuery('');setView(observation)\n        if (expired)")
edit("    setText('')\n    try {\n      const review=","    try {\n      const review=")
edit("      setText(review.instruction)\n","")
edit("&& text.trim() && text.length<=4000 && !policyBlocked", "&& instruction.trim() && instruction.length<=4000 && !policyBlocked")
edit("instruction:text.trim(),","instruction:instruction.trim(),")
edit("""        <p>{t('选中后会读取控件并在本机预览。不会操作鼠标，也不会自动发送。','Preview controls locally. No pointer movement or automatic sharing.')}</p>""",
"""        {refreshNeeded ? <p role="status" data-assist-recover>
          {t('请保持此面板在前台，刷新列表后重新选择窗口。','Keep this panel in front, refresh the list and choose the window again.')}
          {text.trim() && t(' 你的要求已保留。',' Your instructions are still here.')}
        </p> : <p>{t('选中后会读取控件并在本机预览。不会操作鼠标，也不会自动发送。','Preview controls locally. No pointer movement or automatic sharing.')}</p>}""")
edit("""          <EGButton icon={<RefreshCw size={15}/>} disabled={disabled} onClick={list} variant="secondary">{refresh}</EGButton>""",
"""          <EGButton type="button" data-assist-list icon={<RefreshCw size={15}/>} disabled={disabled} onClick={list}
            variant={refreshNeeded?'primary':'secondary'}>{refreshNeeded?t('刷新列表','Refresh list'):refresh}</EGButton>""")
edit("          {!busy && !windows.length && <p>","          {!busy && !refreshNeeded && !windows.length && <p>")
edit("{!single && text.trim() && t(' 你的要求已保留。',' Your instructions are still here.')}",
     "{text.trim() && t(' 你的要求已保留。',' Your instructions are still here.')}")
out=root/'proposal.patch'
with out.open('x',encoding='utf-8',newline='\n') as f:
    f.writelines(difflib.unified_diff(before.splitlines(True),after.splitlines(True),'a/'+rel,'b/'+rel))
with (root/'DesktopAssistPanel.tsx.txt').open('x',encoding='utf-8',newline='\n') as f:
    f.write(after)
print('panel proposal',sha(out.read_bytes()),sha(after.encode()))
