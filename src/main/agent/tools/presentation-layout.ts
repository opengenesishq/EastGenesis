/** A bounded text layout for the native, editable Office generator. It never
 * rewrites copy, guesses extra slide breaks, or rasterizes user text. */
export interface SlideContent { title:string; body:string; bullets:string[] }
export interface SlideLayout {
  titleY:number; titleSize:number; titleH:number
  bodyY:number; bodySize:number; bodyH:number
  bulletsY:number; bulletSize:number; bulletsH:number
  gap:number
}

function ems(text:string):number {
  let em=0
  for(const c of text){
    if (/[\p{M}\u200d\ufe0f]/u.test(c))continue
    em += /[ \t]/.test(c)?0.36:/[il'.,!:;|]/.test(c)?0.33:/[A-ZMW@%]/.test(c)?0.79:c.codePointAt(0)!>255?1.04:0.59
  }
  return em
}
function lines(text:string,size:number,width:number):number {
  if(!text)return 0
  return text.split(/\r\n?|\n/).reduce((sum,p)=>sum+Math.max(1,Math.ceil(ems(p)*size/(width*72*0.92))),0)
}
export function layoutPresentationSlide(item:SlideContent):SlideLayout {
  const compact = !item.bullets.length && ems(item.body)<105 && ems(item.title)<34
  const brief = item.bullets.length<=3 && ems(item.body)<100 && item.bullets.every(line=>ems(line)<45)
  const onlyHeading=!item.body&&!item.bullets.length
  for(let step=0;step<=10;step++){
    // Preserve the established 35 pt minimum for all content slides.
    const titleSize=onlyHeading?Math.max(35,46-step*2):35
    const bodySize=Math.max(16,(compact?30:brief?24:21)-step*2)
    const bulletSize=Math.max(15,(brief?22:19)-step)
    const gap=step<4?12:6
    const titleH=lines(item.title,titleSize,11.8)*titleSize*1.46/72+0.10
    const bodyH=item.body?lines(item.body,bodySize,11.7)*bodySize*1.5/72+0.07:0
    const bulletsH=item.bullets.length
      ? item.bullets.reduce((height,b)=>height+(lines(b,bulletSize,10.9)*bulletSize*1.5+gap)/72,0)+0.11 : 0
    const titleGap=onlyHeading?0:compact?0.52:0.33
    const bodyGap=bodyH&&bulletsH?0.32:0
    const used=titleH+titleGap+bodyH+bodyGap+bulletsH
    if(used>5.80)continue
    const titleY=0.86+(5.80-used)*(onlyHeading?0.48:compact?0.42:brief?0.31:0.08)
    const bodyY=titleY+titleH+titleGap
    return {titleY,titleH,titleSize,bodyY,bodyH,bodySize,bulletsY:bodyY+bodyH+bodyGap,bulletsH,bulletSize,gap}
  }
  throw new Error('单页内容过密，请按页数要求精简或拆分。未自动截断内容或增加页数。')
}
