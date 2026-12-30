// The Sun Catcher, 8 bars, 3/4 at quarter=120. All voices and Foley generated here.
const fs=require('fs'),S=48000,N=12*S,T=2*Math.PI,L=new Float64Array(N),R=new Float64Array(N)
let seed=90
const rnd=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296-.5)*2
const put=(i,v,pan=0)=>{L[i%N]+=v*Math.sqrt((1-pan)*.5);R[i%N]+=v*Math.sqrt((1+pan)*.5)}
const hz=m=>440*2**((m-69)/12)
function note(t0,m,time,vol,pan,k=0){
 const f=hz(m),j=Math.round(t0*S),tau=[.38,.96,1.55,2.2][k]
 for(let i=0;i<time*S;i++){
  let t=i/S,p=T*f*t,e=(1-Math.exp(-t/[.003,.013,.15,.002][k]))*Math.exp(-t/tau)*Math.min(1,(time-t)*14)
  let v=k===0?Math.sin(p+1.1*Math.sin(p*2)*Math.exp(-26*t))+.26*Math.sin(2*p*1.001)*Math.exp(-6*t)+.12*Math.sin(3*p)*Math.exp(-12*t)
  :k===1?Math.sin(p)+.25*Math.sin(p*2)+.12*Math.sin(p*3)*Math.exp(-t*8)
  :k===2?.5*(Math.sin(p*1.003+.06*Math.sin(t*27))+Math.sin(p*.996))*(.42+.58*Math.sin(Math.PI*t/time))
  :Math.sin(p)*.72+.4*Math.sin(2.002*p)*Math.exp(-2*t)+.21*Math.sin(2.72*p)*Math.exp(-5*t)
  put(i+j,v*vol*e,pan)
 }
}
const chords=[[38,57,62,66,71],[35,54,57,62,66],[31,55,59,62,69],[33,52,57,62,64],[35,54,57,62,66],[31,55,59,62,66],[40,55,59,62,66],[33,52,57,61,67]]
for(let [bar,c] of chords.entries()){
 let t=bar*1.5
 note(t,c[0],1.47,.154,-.06,1)
 for(let h=1;h<=4;h++)note(t+.02*h,c[h],2.5,.034,(h-2)*.35,2)
 let n=0
 for(let v of [1,2,4,3,2,3]){
  if(bar===3&&n>=3||bar===7&&n>3){n++;continue}
  note(t+n*.25+(n%2)*.018,c[v],1.29,n===0?.099:n%2?.063:.077,n%2?-.35:.25);n++
 }
}
for(let [t,m,v] of [[.04,78],[.52,81],[.8,83],[1.55,78],[2.05,76],[2.53,74],[3.01,71],[3.52,74],[3.78,76],[4.04,69],[4.56,66],[5.2,86,.064],[5.268,93,.05],[5.87,71],[6.25,74],[6.48,76],[6.72,78],[6.93,81],[7.12,83],[7.34,86],[7.54,90,.081],[8.55,86],[9.06,83],[9.59,81],[10.03,78],[10.53,76],[11.04,73],[11.56,76,.05]]){
 note(t,m,1.93,v||.084,.29,3);note(t+.215,m,1.72,.017,-.44,3)
}
// Sea foam, a soft pedal tick, then a small fountain of overtones.
for(let side of [-1,1]){
 let b=0,a=0
 for(let i=0;i<N;i++){
  let t=i/S,n=rnd();b+=.21*(n-b);a+=.022*(b-a)
  let swell=.026+.011*Math.sin(T*t/4+side*.43)+.064*Math.exp(-(((t-5.23)/.34)**2))+.042*Math.exp(-(((t-6.88)/.25)**2))
  put(i,(b-a)*swell*Math.min(1,i/1700,(N-i)/1700),side*.8)
 }
}
for(let i=0;i<40;i++){
 for(let j=0;j<2350;j++){
  let t=j/S,p=T*t*(i%2?790:610)
  put(Math.round(i*N/40)+j,(Math.sin(p)*.018+rnd()*.014)*Math.exp(-150*t)*(1-Math.exp(-2000*t)),i%2?.46:-.46)
 }
}
for(let i=0;i<19;i++)note(5.03+i*.023,85+[0,2,5,9,12][i%5],.14,.009+rnd()*.004,rnd()*.55,0)
for(let i=0;i<12;i++)note(6.72+i*.065,78+[0,3,5,8,12,15,17,20,24,27,29,32][i],.48,.022,rnd()*.65,3)
let peak=0
for(let i=0;i<N;i++)peak=Math.max(peak,Math.abs(L[i]),Math.abs(R[i]))
let out=Buffer.alloc(N*4)
for(let i=0;i<N;i++){out.writeInt16LE(Math.round(26800*L[i]/peak),4*i);out.writeInt16LE(Math.round(26800*R[i]/peak),4*i+2)}
fs.writeFileSync("tide.pcm",out)
