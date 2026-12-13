# Тексеру есебі

12–13 желтоқсан 2026, Windows және Chrome.

## Автоматты тексеру

| Тексеру | Нәтиже |
| --- | --- |
| `npm run typecheck` | Өтті |
| `npm run build` | Өтті. Қорытылған JS шамамен 125 кБ gzip, Stockfish WASM бөлек 7,28 МБ |
| `npm test` | 26 тест өтті |
| `npm run test:e2e -- --workers=1` | 5 браузер тесті өтті |
| `python -m unittest engine.test_tracking -v` | 4 тест өтті |
| `npm audit --omit=dev` | Осалдық табылмады |

Тесттер 64 ұяшық, төрт бағыт, қате төртбұрыш, түс пен бос ұяшық, жай жүріс, алу, рокировка, en passant, төрт түрлену, екі жүрісті қалпына келтіру, қайталанған және заңсыз жүрістерді қабылдамау, сағат, PGN, камера рұқсаты мен ажырауы, шағылысу мен жарық әсерінің бір бөлігін қамтиды. Браузер тесті нақты Stockfish WASM-ды іске қосып, тоқтату мен қайта талдауды, сондай-ақ YOLO архивіндегі 31 қорап пен класс тізімін тексерді.

## Бейне үлгісі және өнімділік

Жинақтағы камера скриншотымен автоматты бұрыш пен бағыт тексерілді. Шабыт бейнесінің бір кадры да тор іздеумен тексерілді. Шабыт бейнесінде өлшенген PGN эталоны жоқ.

Playwright 960 × 720 Canvas бейнесін пайдаланып `e4 d5 exd5` тізбегін дәл тіркеді. Қол тақтаны жауып тұрған аралықта жүріс жазылмады. Соңғы бақылау аралығында өңдеу 1,3 FPS, жұмысшының орташа уақыты 604,8 мс, тұрақтанған позициядан растауға дейін 668 мс болды. Қол алынғаннан экрандағы алғашқы жүріске дейін 2907 мс өтті. Сол аралықта 1643 кадр өткізілді, JS heap 15,5 МиБ болды. Бұл көрсеткіштер браузер тестінің нақты орындалуына қатысты.

Тіркелген шағын үш жүрістік үлгіде барлық күтілген жүріс дұрыс жазылды. Дәлдік пен толықтықты бағалау үшін белгіленген нақты партиялар жиыны әлі керек. 30 FPS өңдеу мақсаты осы бақылауларда орындалмады.

## Алдыңғы шығарылым

- Дереккөз [eb6f8049038e9ee6bf5a6b3caa2d715bc6c8ca29](https://github.com/ansaganakhat/ChessVision.kz/commit/eb6f8049038e9ee6bf5a6b3caa2d715bc6c8ca29).
- [Vercel Preview](https://chessvision-a6fbieb3n-ansagan1.vercel.app/) Vercel тіркелгісімен ашылады. Ықшамдалған қолданба файлы және WASM ресурсы тексерілді.
- [Өндіріс](https://chessvision-kz.vercel.app/) сол SHA-дан құрастырылып, өзгермеген HTTPS доменінде қолжетімді. WASM HTTP 200 және `application/wasm` берді. Камераға `camera=(self)` рұқсаты бар.

## Нақты жабдық

Өндіріс сайтында **Streaming Webcams (1bd2:2cb5)** камерасы ашылды. 2560 × 1440 режимі браузерде жұмыс істеді, бірақ осы қондырғыда ойын алаңының жоғарғы шеті қиылды. 2592 × 1944 режимінде 64 ұяшық түгел көрініп, браузер төрт бұрышты автоматты тапты. Пайдаланушы сипаттаған a1 жоғарғы сол жақ бағыт үшін 90° бұру қолданылды. Калибрлеу кезінде өлшенген аралықта камера секундына 29,3 кадр берді. Перспективаны түзету жұмысшысы сол аралықта 9,8 FPS өңдеді.

Нақты камераның 35 бос-тақта кадрында қалыпты шудан екі кадр арасындағы жарық айырмасы ұяшық үлгілерінің 0,83–1,50%-ына әсер етті. Калибрлеу қозғалыс бағасын осы дерекпен түзеткен соң браузер 640 × 640 бос тақта эталонын сәтті түсірді.

Бастапқы позициядағы 16 ақ, 16 қара және 32 бос ұяшық тексерілді. Түсті жіктеу фигура жанындағы көлеңке әсерін азайту үшін ұяшық ортасын көбірек пайдаланады. Нақты `e2e4` түсірілімінде e2 ортасында 36 нүктенің 0–1-і, e4 ортасында 27–30-ы фоннан ерекшеленді. Шеткі әлсіз көлеңке түзетілген соң сегіз нақты кадрдың әрқайсысында жалғыз заңды сәйкестік `e2e4` болды.

Көлеңке түзетілген соң нақты USB камерада `e2e4` қайта орындалды. Виртуалды күйдің кезегі қараға өтті, SAN журналында `e4` бір рет жазылды және экспорт `1. e4 *` болды. Автоматты сағат ақтардан қараларға ауысты. Күй тұрақтанғаннан растауға дейін 367 мс. Сол диагностика аралығында түсіру 30,0 FPS, өңдеу 6,8 FPS, жұмысшы 116,8 мс және JS heap 26,3 МиБ болды. Қайта ойнату үшін калибрлеу сол USB камераның бұрын түсірілген физикалық кадрларынан сақталып, іске қосарда нақты тақтамен қайта тексерілді.
Өндірістік интерфейсте телефон ені 390 px тексерілді. Қазақша, орысша және ағылшынша тілдер ауысты. Rapid 10 + 5 режимінде e4 расталғанда ақ сағатқа бес секунд қосылып, қара сағат іске қосылды.

Жабдықта `d7d5` 400 мс, `e4xd5` 333 мс ішінде расталды. Әр SAN жүрісі бір рет жазылды. Сағат d5-тен кейін ақтарға, алудан кейін қараларға ауысты. Қалпына келтірілген виртуалды тақтада 31 фигура, d5-те ақ пешка және e4 пен d7 бос екені DOM арқылы тексерілді. Экспортталған PGN жүрістері: `1. e4 d5 2. exd5 *`.

Ақтың қысқа рокировкасы бірінші толық кадрлық сынақта 400 мс, автоматты сағат пен күй журналы қосылған қайталауда 550 мс ішінде расталды. SAN журналында бір ғана `O-O`. Патша g1-де, тура f1-де, кезек қараға өтті және ақтардың рокировка құқығы өшті. Сағат журналы бір рет ақтардан қараларға ауысты. Бақылау журналында заңсыз немесе қосымша жүріс болған жоқ.

En passant 433 мс ішінде бір `exd6` ретінде жазылды. d6-да ақ пешка, e5 және d5 бос, тақтада бес фигура қалды. En passant құқығы өшті. Автоматты сағат бір рет қараларға ауысты, бақылау журналында заңсыз жүріс болған жоқ.

Нақты USB сынағында тұрақты позициядан түрлену таңдауының ашылуына 598 мс, Knight таңдауынан растау мен сағат ауысуына 47 мс өтті. Төрт нұсқа көрінді. Уақытша қайта тексеру кезінде панель экранда қалды, таңдау уақытша өшірілді. Растауға дейін PGN өзгермеді. Бір ғана `d8=N` жазылды, d8-де ақ ат көрсетілді және сағат қараға бір рет ауысты.

## Қатар жүрістер және өнімділік

| USB сынағы | Алғашқы анық кадрлар арасы | Нәтиже |
| --- | --- | --- |
| Бастапқы өлшем | 2883 мс | Rh7 және Rf2 ретімен бір рет жазылды. Алғашқы анық кадрдан растау 533 және 683 мс. Сағат екі рет ауысты. |
| 750 мс мақсаты, алғашқы кері сынақ | 5800 мс | Жүрістер тіркелмеді. Бос a3 ұяшығы жалған бос емес болып жіктелді. |
| 750 мс мақсаты, қайталау | 5683 мс | Rh7, Rf2 және екі ауысу тіркелді. Растау 1100 және 733 мс. |
| 500 мс мақсаты | 4584 мс | Rh8 және Rf1 бір топта дұрыс ретпен жазылды. Сол жинақ екі жүріске бір растау уақытын берген. |
| 250 мс мақсаты | 4300 мс | Қолданба растауды ұсынды, бірақ жүріс тіркемеді. Жеке растау кідірісі өлшенген жоқ. |

Кестедегі аралық — камера өңдеуге жеткізген алғашқы анық позициялардың арасы. Оған қолдың көрінуі, бейне кадрларының сиреуі және кадр жеткізуі кіреді. Қолдың физикалық қозғалыс уақыты тәуелсіз өлшенген жоқ. Осы құрылғыда сенімді ең аз аралық және 750, 500, 250 мс жабдық мақсаттары анықталған жоқ.

Тұрақты тақтаны нақты USB камерадан сынауда 2592 × 1944 түсірумен, 960 пиксель жұмыс ені кезінде браузер 30,4 FPS ұсынды және диагностикалық цикл 8,4 FPS өңдеді. Кадрды Canvas арқылы оқудың медианасы 96,8 мс, p95 104,2 мс. 1280 × 960 толық алаң режимінде сол цикл 29,2 FPS ұсынылған кадрдың 18,2 FPS-ін өңдеді. Камерадан браузер функциясына дейін медиана 17,2 мс, p95 34,1 мс. Canvas оқуы 34,9/38,6 мс, түзету 4,2/6,5 мс, белгілер 1,2/3,1 мс, бос ұяшық пен түс жіктеуі және жабылу тексеруі бірге 4,5/6,2 мс, бір жүрістің заңдылығын салыстыру 3,3/4,6 мс болды. Мұндағы жұптар медиана мен p95-ті көрсетеді. Қолды бөлек тану моделі қолданылмайды. Жабылу бағасы сол жіктеу кезеңіне кіреді.

Тұрақтану үшін үш кадр және кемінде 330 мс қажет. Жаңартылған кадр жоспарлаушы бос жұмысшыға қосымша кідіріс қоспайды және бос калибрлеу көрінісі үшін кадрды қажет кезде ғана оқиды. Дәлелденген екі жүріс бірге жарияланса да, олардың камера дәлеліне сүйенген жеке сағат белгілері және растау уақыты сақталады. Дәлел жеткіліксіз болса, оператор шешеді. 1000, 750, 500 және 250 мс таза бақылау аралықтары автоматты қайталауда тексерілді. Нақты USB ойынын толық матқа дейін қайталау кейінге қалдырылды, автоматтандырылған жұмысшы сынағы бастапқы позициядан матқа дейін жүргізілді.

Қорытынды браузер сынағында кеңейтілген калибрлеу, жабылу кезіндегі түрлену панелі, толық маттық ойын және WASM талдауы өтті. Canvas бейнесінің соңғы диагностикасы 28,6 FPS түсіру, 11,4 FPS өңдеу, 54,4 мс жұмысшы уақыты және 433 мс тұрақтанудан растауға дейінгі кідіріс көрсетті.

## Frame pipeline follow-up after 6faab00

A static-board A/B benchmark used the physical Streaming Webcams USB device in headless Chrome, with a 960 × 720 processing raster and the same calibrated geometry and classifier. Each transport was sampled for 27 frames per capture mode. The first four observations were discarded. The rows below are from the instrumented worker and capture harness, with the same one-frame-in-flight rule. They are short static-board observations, independent of game performance.

| USB capture | Transport | Presented FPS | Processed FPS | Draw and readback median/p95 | Vision median/p95 | Submit to reply median/p95 |
| --- | --- | ---: | ---: | --- | --- | --- |
| 2592 × 1944 | Transferable VideoFrame and OffscreenCanvas | 30.2 | 8.1 | 92.2 / 116.9 ms | 7.6 / 14.1 ms | 105.2 / 130.7 ms |
| 2592 × 1944 | Main Canvas and transferred ImageData buffer | 30.0 | 10.5 | 64.0 / 76.3 ms | 4.1 / 6.3 ms | 69.1 / 102.2 ms |
| 1280 × 960 | Transferable VideoFrame and OffscreenCanvas | 30.4 | 16.7 | 24.7 / 38.0 ms | 4.4 / 12.2 ms | 34.8 / 60.0 ms |
| 1280 × 960 | Main Canvas and transferred ImageData buffer | 29.0 | 22.8 | 17.7 / 23.8 ms | 3.1 / 6.2 ms | 22.0 / 30.1 ms |

The two routes transfer ownership across the worker boundary. Canvas draw, readback and VideoFrame pixel conversion can still make copies. An exploratory full-resolution RGBA VideoFrame.copyTo call wrote 20.2 MB at 2592 × 1944 in 95.1 ms and 4.9 MB at 1280 × 960 in 25.7 ms. Those were single calls. This route is excluded from the release. The browser's video-frame callback is the primary scheduler. Animation callbacks and a transferable Canvas buffer cover unavailable APIs.

The production selector keeps large-frame readback off the UI thread when supported. On smaller streams it compares warm samples and prefers main Canvas only when median main-thread readback is at most 24 ms and median round trip improves by more than 15%. It stops the main-thread trial early after two readbacks above 30 ms. High-resolution Canvas was faster in this benchmark, but its 64 ms median readback blocked the main thread. The two paths produce the same class of RGB inputs through device-dependent browser rendering. Hardware results can differ across browser, camera and acceleration settings.

On one real-camera image, 120 interleaved samples compared the full perspective warp plus description with direct descriptor reads through the same source map. All pixel-derived square features and board-edge readings were exactly equal. Median/p95 fell from 4.8/7.0 ms to 2.2/3.0 ms. The full corrected raster is materialized only when a preview or dataset image needs it. The automated regression also checks equality with a nontrivial homography and compares the resulting classifications. Stabilization now maintains a running count of consecutive evidence frames with the existing three-frame and 330 ms guards.

Diagnostics distinguish browser-presented and processed FPS, browser presentation gaps, busy-worker skips and failed transfers. They also show readback, processing after readback and the first observed motion to the confirmation decision. A frozen stream ages out the live readings and its promotion choices become unavailable until fresh evidence arrives. Uncertain square count and heuristic occupancy confidence summarize current board evidence. The confidence percentage is an engineering signal and is not an empirical accuracy rate.

Each committed ply stores its SAN in PGN and retains the clock handoff timestamp, active side, clock snapshot, confirmation timestamp and separate camera evidence timestamp when available. If a sequence was recovered, the confirmed plies can share the confirmation instant while keeping distinct camera and clock timestamps. Missing intermediate evidence is represented as unavailable.

The new measurements establish a static USB profile only. They do not establish sustained 30 FPS processing, subsecond physical move reliability or new field precision and recall. The controlled move trials remain pending. See [Controlled USB camera acceptance](USB_ACCEPTANCE.md).

Final regressions passed. Typecheck, production build, 28 unit tests, six browser tests and four legacy Python tests completed successfully. The browser suite included the animation/Canvas fallback, stalled-camera and occlusion safeguards for pending promotion, SAN and clock metadata, Dataset Studio export, replay through checkmate, Stockfish WASM and the supplied board image. The synthetic capture fixture sampled 27.7 presented FPS and 20.8 processed FPS in its final diagnostic window with the measured Canvas route. It recorded 11 presentation gaps and 191 busy-worker skips during the fixture session. These values do not describe physical USB performance.

## High-speed occupancy tracker compared with b02965e

Tracking now keeps a per-square normalized reference, occupancy, color and confidence in the worker. The authoritative chess.js game provides piece identity. IndexedDB saves the 64 calibrated square polygons and the empty-board and color model. The PGN and clock records persist across sessions. The worker still samples alignment and motion on each processed frame. It evaluates changed and uncertain squares first and sweeps the whole board every 240 ms of processed-frame time, after occlusion, and during alignment changes.

The two-frame path requires a unique legal ordinary move, two matching clear observations, and strong evidence at both the source and destination. A source shadow, occlusion, capture, castling, en passant, promotion or ambiguity retains longer verification. The worker waits for an ordered acknowledgment from the game state before proposing another move. Two-ply recovery requires camera evidence of the intervening position to commit automatically. The per-move record preserves the evidence time, clock time, confirmation time and active color alongside SAN from the PGN.

### Recorded USB frame benchmark

Both revisions used the same three 640 × 480 frames previously recorded with the physical USB camera. The empty frame calibrated the common model. Each run replayed nine initial-position frames and 18 post-e4 frames at scheduled 40 ms intervals. Both revisions used the same pixel bytes and perspective map. After 18 warmup runs, 120 alternating runs per revision measured descriptor extraction, occupancy classification, legal matching and applying each recognized move. The benchmark ran on the Windows host in Node. It excluded browser frame delivery, video transfer, Canvas readback, rendering and physical motion.

| Measure | b02965e | New tracker |
| --- | ---: | ---: |
| Timed frames | 3,240 | 3,240 |
| Per-frame median | 4.15 ms | 2.97 ms |
| Per-frame p95 | 10.34 ms | 8.24 ms |
| Median squares reclassified per frame | 64 | 6 |
| Mean squares reclassified per frame | 64 | 18.70 |
| SAN per replay | one e4 | one e4 |
| Clear evidence to confirmation on replay timeline | 360 ms | 360 ms |

All 64 occupancy and color labels matched between versions on all 27 scheduled frames. The vacated e2 square had heuristic confidence 0.40, below the 0.70 cutoff for the two-frame path. The automated high-confidence fixture confirmed 55 ms after its first clear observation. Automated observation replays at 1,000, 750, 500 and 250 ms preserved move order, separate evidence timestamps and clock handoffs. Those intervals describe the replay inputs.

### Regression and hardware acceptance

- Type check and production build passed. The final suite ran 32 unit tests, six Chrome browser tests and four legacy tracker tests.
- Chrome exercises the native video callback and Canvas fallback, starting-position verification, first automatic clock activation, occlusion, alignment, captures, promotion, full-game checkmate, Stockfish, replay and Dataset Studio. In one 960 × 720 rendered fixture window, the app reported 27.4 presented FPS and 4.3 processed FPS, with 112.7 ms mean frame draw and readback and 6.0 ms mean subsequent vision work. These figures describe that fixture window.
- Live USB throughput and move reliability still require the [controlled USB camera acceptance protocol](USB_ACCEPTANCE.md). The 25–30 processed FPS and 50–150 ms high-confidence physical confirmation targets remain open, along with qualifying physical rapid-pair intervals and a full physical game on this build.
