import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';

type Fixture = { put: (fen: string) => void; remove: () => void; end: () => void; hand: (active: boolean) => void; opened: number; max: number; imageReady: () => boolean; shift: (x: number) => void };
declare global { interface Window { cameraFixture: Fixture } }
const EMPTY = '8/8/8/8/8/8/8/8';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
const E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR';
const E4_D5 = 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR';
const EXD5 = 'rnbqkbnr/ppp1pppp/8/3P4/8/8/PPPP1PPP/RNBQKBNR';

async function installFixture(page: Page, image?: string) {
  await page.addInitScript(({ fen, image }) => {
    let current = fen, obstruction = false, offset = 0;
    const canvas = document.createElement('canvas');
    canvas.width = 960; canvas.height = 720;
    const ctx = canvas.getContext('2d')!;
    const file = image ? new Image() : null;
    if (file) file.src = image!;
    let tracks: MediaStreamTrack[] = [];
    function render() {
      ctx.fillStyle = '#26312b'; ctx.fillRect(0, 0, 960, 720);
      if (file?.complete && file.naturalWidth) { ctx.drawImage(file, 0, 0, 960, 720); return; }
      const states = current.replace(/\//g, '').replace(/[1-8]/g, n => '-'.repeat(Number(n)));
      for (let i = 0; i < 64; i++) {
        const row = Math.floor(i / 8), col = i % 8, x = 160 + col * 80 + offset, y = 40 + row * 80;
        ctx.fillStyle = (row + col) % 2 ? '#786d62' : '#d1cabd';
        ctx.fillRect(x, y, 80, 80);
        const piece = states[i];
        if (!piece || piece === '-') continue;
        ctx.fillStyle = piece === piece.toUpperCase() ? '#fff9ea' : '#201d1a';
        ctx.beginPath(); ctx.arc(x + 40, y + 40, 23, 0, Math.PI * 2); ctx.fill();
      }
      if (obstruction) { ctx.fillStyle = '#bb7b65'; ctx.fillRect(260, 200, 490, 400); }
    }
    render();
    if (file) file.addEventListener('load', render, { once: true });
    window.setInterval(render, 1000 / 32);
    const fixture: Fixture = {
      put: value => { current = value; render(); }, remove: () => { current = '8/8/8/8/8/8/8/8'; render(); },
      end: () => { tracks.forEach(track => { track.stop(); track.dispatchEvent(new Event('ended')); }); },
      hand: active => { obstruction = active; render(); }, shift: x => { offset = x; render(); },
      opened: 0, max: 0, imageReady: () => !file || file.complete && file.naturalWidth > 0,
    };
    window.cameraFixture = fixture;
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', { value: async () =>
      [{ deviceId: 'fixture-usb', kind: 'videoinput', label: 'Fixture USB camera' }] });
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async (constraints: MediaStreamConstraints) => {
      if ((constraints.video as MediaTrackConstraints).width && typeof (constraints.video as MediaTrackConstraints).width === 'object') {
        throw new DOMException('Fixture supplies only one geometry', 'OverconstrainedError');
      }
      const media = canvas.captureStream(30);
      const [track] = media.getVideoTracks();
      tracks.push(track);
      Object.defineProperty(track, 'getSettings', { value: () => ({ deviceId: 'fixture-usb', width: 960, height: 720, frameRate: 30 }) });
      fixture.opened++;
      fixture.max = Math.max(fixture.max, tracks.filter(t => t.readyState === 'live').length);
      return media;
    } });
  }, { fen: EMPTY, image });
}

async function connect(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => window.cameraFixture.imageReady());
  await page.getByRole('button', { name: 'Start Setup' }).click();
  await page.getByRole('button', { name: 'Enable camera' }).click();
  await expect(page.getByText('Camera live', { exact: true })).toBeVisible();
}
async function manualCorners(page: Page) {
  const video = page.getByLabel('Camera preview', { exact: true });
  await video.scrollIntoViewIfNeeded();
  const box = (await video.boundingBox())!;
  for (const [x, y] of [[160, 40], [800, 40], [800, 680], [160, 680]]) {
    await page.mouse.click(box.x + box.width * x / 960, box.y + box.height * y / 720);
  }
}

test('falls back to animation callbacks and Canvas when modern frame APIs are unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', { value: undefined });
    Object.defineProperty(window, 'VideoFrame', { value: undefined });
  });
  await installFixture(page);
  await connect(page);
  await page.getByRole('button', { name: 'Diagnostics', exact: true }).click();
  const diagnostics = page.locator('.game-panel .measurements');
  await expect(diagnostics).toContainText('Canvas → ImageData');
  await expect(diagnostics.locator('div').filter({ hasText: 'Capture FPS' })).toContainText(/[1-9]\d*\.\d/);
  await expect(diagnostics.locator('div').filter({ hasText: 'Processing FPS' })).toContainText('—');
});

test('fixture camera, calibration, legal capture, occlusion, realignment and disconnect', async ({ page }) => {
  test.setTimeout(150_000);
  await installFixture(page);
  await connect(page);
  await expect(page.getByRole('combobox', { name: 'Camera', exact: true })).toHaveValue('fixture-usb');
  await page.getByRole('button', { name: 'Apply camera settings' }).click();
  await expect(page.getByText('Camera live', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.cameraFixture.max)).toBe(1);
  await page.getByRole('button', { name: 'Continue' }).click();
  await manualCorners(page);
  await expect(page.getByRole('button', { name: 'Confirm corners' })).toBeEnabled();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Confirm corners' })).toBeDisabled();
  await manualCorners(page);
  await expect(page.getByRole('button', { name: 'Confirm corners' })).toBeEnabled();
  await page.getByRole('button', { name: 'Confirm corners' }).click();
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Starting Position Scan' })).toBeVisible();
  await page.evaluate(fen => window.cameraFixture.put(fen), START);
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Validation' })).toBeVisible();
  await page.getByRole('button', { name: 'Verify position' }).click();
  await page.getByRole('button', { name: 'Start Game', exact: true }).click();
  await expect(page.getByText('Waiting for a move', { exact: true })).toBeVisible();
  await page.evaluate(() => window.cameraFixture.hand(true));
  await page.evaluate(fen => window.cameraFixture.put(fen), E4);
  await expect(page.getByText('Board obstructed', { exact: true })).toBeVisible();
  await page.waitForTimeout(550);
  await expect(page.getByTestId('move-list')).not.toContainText('e4');
  const start = Date.now();
  await page.evaluate(() => window.cameraFixture.hand(false));
  await expect(page.getByTestId('move-list')).toContainText('e4');
  const firstPhysicalTurn = await page.evaluate(() => JSON.parse(localStorage.getItem('cv.active-session.v1')!));
  expect(firstPhysicalTurn.clock).toMatchObject({ automatic: true, started: true, active: 'b' });
  expect(firstPhysicalTurn.clock.ms.w).toBe(300000);
  console.log('Fixture hand-clear to e4 DOM ' + (Date.now() - start) + ' ms, ' +
    await page.locator('.compact .measurements').innerText());
  await page.evaluate(fen => window.cameraFixture.put(fen), E4_D5);
  await expect(page.getByTestId('move-list')).toContainText('d5');
  await page.evaluate(fen => window.cameraFixture.put(fen), EXD5);
  await expect(page.getByTestId('move-list')).toContainText('exd5');
  await page.waitForTimeout(400);
  await expect(page.getByTestId('move-list').getByRole('button')).toHaveCount(3);
  await page.getByRole('button', { name: 'Dataset Studio', exact: true }).click();
  const studio = page.getByRole('dialog');
  await studio.getByRole('checkbox').check();
  await studio.getByRole('button', { name: 'Capture and annotate' }).click();
  await expect(studio.locator('.dataset-preview rect')).toHaveCount(31);
  const zipDownload = page.waitForEvent('download');
  await studio.getByRole('button', { name: 'Export YOLO ZIP' }).click();
  const contents = unzipSync(readFileSync((await (await zipDownload).path())!));
  expect(strFromU8(contents['data.yaml'])).toContain('11: black_king');
  const labels = Object.keys(contents).find(p => p.startsWith('labels/train/') && p.endsWith('.txt'))!;
  expect(strFromU8(contents[labels]).trim().split('\n')).toHaveLength(31);
  await studio.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Resync and resume' }).click();
  await expect(page.getByText('Waiting for a move', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Diagnostics', exact: true }).click();
  const diagnostics = page.locator('.game-panel .measurements');
  await expect(diagnostics).toContainText('Frame transport');
  await expect(diagnostics.locator('div').filter({ hasText: 'Occupancy confidence' })).toContainText(/\d+%/);
  await expect(diagnostics).toContainText('Busy worker skips');
  const records = await page.evaluate(() => JSON.parse(localStorage.getItem('cv.active-session.v1')!).records);
  expect(records).toHaveLength(3);
  for (const entry of records) {
    expect(Date.parse(entry.evidenceAt)).toBeLessThanOrEqual(Date.parse(entry.stamp));
    expect(Date.parse(entry.stamp)).toBeLessThanOrEqual(Date.parse(entry.confirmedAt));
  }
  expect(records.map((entry: { active: string }) => entry.active)).toEqual(['b', 'w', 'b']);
  console.log('Fixture diagnostics ' + await diagnostics.innerText());
  await page.evaluate(() => window.cameraFixture.shift(10));
  await expect(page.getByText('Camera alignment changed', { exact: true })).toBeVisible();
  await page.evaluate(() => window.cameraFixture.end());
  await expect(page.getByText('Camera disconnected. Reconnect and verify calibration.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reconnect' })).toBeEnabled();
  await page.reload();
  await expect(page.getByTestId('move-list')).toContainText('exd5');
  await page.getByRole('button', { name: 'Correct position' }).click();
  const correction = page.getByRole('dialog');
  const promoFen = '4k2r/3P4/8/8/8/8/8/5RK1';
  await correction.getByRole('textbox', { name: 'FEN position' }).fill(promoFen + ' w - - 0 1');
  await correction.getByRole('button', { name: 'Start from FEN' }).click();
  await page.evaluate(fen => window.cameraFixture.put(fen), promoFen);
  await page.getByRole('button', { name: 'Start Setup' }).click();
  await page.getByRole('button', { name: 'Enable camera' }).click();
  await page.getByRole('button', { name: 'Verify saved calibration' }).click();
  await page.getByRole('button', { name: 'Verify position' }).click();
  await page.getByRole('button', { name: 'Start Game' }).click();
  await page.getByRole('button', { name: 'Pause tracking' }).waitFor();
  await page.evaluate(() => window.cameraFixture.put('3Nk2r/8/8/8/8/8/8/5RK1'));
  const knight = page.locator('.decision').getByRole('button', { name: 'Knight' });
  await expect(knight).toBeEnabled();
  const cameraPreview = page.getByLabel('Camera preview', { exact: true });
  await cameraPreview.evaluate(video => (video as HTMLVideoElement).pause());
  await expect(knight).toBeDisabled();
  await expect(knight).toBeVisible();
  await expect(page.getByTestId('move-list').getByRole('button')).toHaveCount(0);
  await cameraPreview.evaluate(video => (video as HTMLVideoElement).play());
  await expect(knight).toBeEnabled();
  await page.evaluate(() => window.cameraFixture.hand(true));
  await expect(knight).toBeDisabled();
  await expect(knight).toBeVisible();
  await expect(page.getByTestId('move-list').getByRole('button')).toHaveCount(0);
  await page.evaluate(() => window.cameraFixture.hand(false));
  await expect(knight).toBeEnabled();
  await knight.click();
  await expect(page.getByTestId('move-list').getByRole('button')).toHaveCount(1);
  await expect(page.locator('[data-square="d8"] [data-piece="wN"]')).toBeVisible();

  await page.getByRole('button', { name: 'Correct position' }).click();
  await correction.getByRole('textbox', { name: 'FEN position' }).fill(START + ' w KQkq - 0 1');
  await correction.getByRole('button', { name: 'Start from FEN' }).click();
  await page.evaluate(fen => window.cameraFixture.put(fen), START);
  await page.getByRole('button', { name: 'Resync and resume' }).click();
  await page.getByRole('button', { name: 'Pause tracking' }).waitFor();
  for (const [fen, san] of [
    ['rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR', 'f3'],
    ['rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR', 'e5'],
    ['rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR', 'g4'],
    ['rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR', 'Qh4#'],
  ]) {
    await page.evaluate(fen => window.cameraFixture.put(fen), fen);
    await expect(page.getByTestId('move-list').getByText(san, { exact: true })).toHaveCount(1);
  }
  await expect(page.getByText('Checkmate', { exact: true })).toBeVisible();
  await expect(page.getByTestId('move-list').getByRole('button')).toHaveCount(4);
});

for (const [name, message] of [
  ['NotAllowedError', /Camera permission denied/],
  ['NotFoundError', /No selected camera is available/],
] as const) {
  test('shows actionable camera ' + name, async ({ page }) => {
    await page.addInitScript(name => Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      throw new DOMException('', name);
    } }), name);
    await page.goto('/');
    await page.getByRole('button', { name: 'Start Setup' }).click();
    await page.getByRole('button', { name: 'Enable camera' }).click();
    await expect(page.getByRole('alert')).toHaveText(message);
  });
}

test('manual moves, corrected position, reviewed game, actual WASM and cancellation', async ({ page }) => {
  test.setTimeout(65_000);
  await page.goto('/');
  await page.getByLabel('Mode', { exact: true }).selectOption('manual');
  await page.getByText('Select a source and destination square, or drag a piece.').click();
  const form = page.locator('.keyboard-move form');
  const move = async (from: string, to: string) => {
    await form.locator('select[name="from"]').selectOption(from);
    await form.locator('select[name="to"]').selectOption(to);
    await form.getByRole('button', { name: 'Apply' }).click();
  };
  await move('e2', 'e4');
  await expect(page.getByTestId('move-list')).toContainText('e4');
  await move('e7', 'e5');
  await page.getByRole('button', { name: 'Correct position' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('move-list').getByRole('button')).toHaveCount(1);
  await move('c7', 'c5');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.getByText('Finish the game to unlock engine analysis.')).toBeVisible();
  await page.getByRole('button', { name: 'End game', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'End game', exact: true }).click();
  await page.getByRole('button', { name: 'Analyze game' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Analyze game' })).toBeEnabled();
  await page.getByRole('spinbutton', { name: 'Depth' }).fill('5');
  await page.getByRole('button', { name: 'Analyze game' }).click();
  await expect(page.getByText('ChessVision score · White', { exact: true })).toBeVisible({ timeout: 25000 });
  await expect(page.getByText('Stockfish could not complete the analysis.')).toHaveCount(0);
  await expect(page.locator('.review-list button')).toHaveCount(2);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export PGN', exact: true }).click();
  const file = await (await download).path();
  expect(readFileSync(file!, 'utf8')).toContain('1. e4 c5');
  await page.reload();
  await expect(page.getByTestId('move-list')).toContainText('c5');
  await page.getByRole('button', { name: 'Game history' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Open game' })).toHaveCount(1);
});

const reference = new URL('../../reference/current-camera.png', import.meta.url);
test('finds the playable square grid in the supplied overhead screenshot', async ({ page }) => {
  test.setTimeout(60_000);
  test.skip(!existsSync(reference), 'Optional camera reference is supplied with the local starter');
  await installFixture(page, 'data:image/png;base64,' + readFileSync(reference).toString('base64'));
  await connect(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Find board' }).click();
  await expect(page.getByRole('button', { name: 'Confirm corners' })).toBeEnabled({ timeout: 20_000 });
  const corners = await page.locator('.grid-overlay circle').evaluateAll(nodes => nodes.map(node =>
    [Number(node.getAttribute('cx')) / 1000, Number(node.getAttribute('cy')) / 1000]));
  const annotated = [[0.361, 0.129], [0.77, 0.12], [0.777, 0.841], [0.365, 0.857]];
  for (let i = 0; i < 4; i++) {
    expect(Math.hypot(corners[i][0] - annotated[i][0], corners[i][1] - annotated[i][1])).toBeLessThan(0.043);
  }
  await page.getByLabel('Board orientation').selectOption('180');
  const labels = await page.locator('.corner-label').allTextContents();
  expect(labels).toEqual(['a8', 'h8', 'h1', 'a1']);
  await expect(page.getByLabel('Rectified board · 640 × 640')).toBeVisible();
});
