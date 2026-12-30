import https from 'node:https'
import fs from 'node:fs'

function download(url, out) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, res => {
      const code = res.statusCode
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume()
        const next = new URL(res.headers.location, url).href
        console.log(`  重定向 -> ${next.slice(0, 80)}...`)
        download(next, out).then(resolve).catch(reject)
        return
      }
      const w = fs.createWriteStream(out)
      res.pipe(w)
      w.on('finish', () => resolve(fs.statSync(out).size))
      w.on('error', reject)
    })
    req.on('error', reject)
  })
}

download('https://aka.ms/vs/17/release/vs_buildtools.exe', './vsbt.exe')
  .then(s => console.log('✅ 下载完成, size:', s))
  .catch(e => { console.error('❌', e.message); process.exit(1) })
