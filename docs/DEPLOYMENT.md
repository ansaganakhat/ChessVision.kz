# GitHub және Vercel

- GitHub жобасы [ansaganakhat/ChessVision.kz](https://github.com/ansaganakhat/ChessVision.kz).
- Vercel жобасы `ansagan1/chessvision-kz`. Өндіріс домені [chessvision-kz.vercel.app](https://chessvision-kz.vercel.app).
- Framework **Vite**, root **web**, build **npm run build**, output **dist**. `web/vercel.json` камераны сол HTTPS origin ішінде рұқсат етеді және WASM ресурсына MIME түрін береді.
- Браузер режиміне орта айнымалысы керек емес. `VITE_CHESSVISION_WS` қажет болса бұрынғы шлюздің әдепкі мекенжайын береді.

Өзгерісті feature тармағына жібермес бұрын `npm run typecheck`, `npm test`, `npm run build` және `npm run test:e2e` іске қосыңыз. Алдын ала орналастырудың SHA мәнін, дайын күйін, HTML-ді, жұмысшы бумасын және WASM тақырыбын тексеріңіз. Қорғалған preview үшін Vercel тіркелгісі не жобада рұқсат етілген аутентификация қажет. Сынақтан өткен өзгерісті ғана өндіріске жариялаңыз және тұрақты домендегі нұсқаны қайта тексеріңіз.

Бұл шығарылым feature тармағындағы тексерілген preview-ден өндіріс нысанасына қайта құрастырылды. Нақты SHA және домендер тест есебінде көрсетілген.
