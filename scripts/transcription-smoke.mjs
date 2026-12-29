import { _electron } from 'playwright';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { makeScene } from '../src/core/project.js';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const shots = join(root, 'artifacts', 'transcription');
await mkdir(shots, { recursive:true });
const temp = await mkdtemp(join(shots, 'test-'));
const assets = join(temp, 'assets');
await mkdir(assets);
const scene = makeScene('Тест звука');
await writeFile(join(assets, 'project.json'), JSON.stringify({version:1, activeId:scene.id, scenes:[scene], extensions:[]}));
const env = { ...process.env, PERSPECTIVEVTT_USER_DATA: join(temp,'profile'), PERSPECTIVEVTT_CAMPAIGNS:join(temp,'campaigns'),
  HOLLOWTABLE_ASSETS:assets, HOLLOWTABLE_ROOMS:join(temp,'rooms'), PORT:'5197', ROOM_PORT:'0', ROOM_HOST:'127.0.0.1',
  HOLLOWTABLE_EXTERNAL_CHECK:'0', HOLLOWTABLE_OPEN_BROWSER:'0' };
delete env.ELECTRON_RUN_AS_NODE;
const exe = process.env.DESKTOP_EXECUTABLE;
const app = await _electron.launch({ executablePath:exe||join(root,'node_modules/electron/dist/electron.exe'), args:exe?[]:[root],env,timeout:45000 });
const pid = await app.evaluate(() => process.pid);
const child = (close = false) => execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
  "$p=Get-CimInstance Win32_Process -Filter \"ParentProcessId="+pid+" AND Name='Replika.exe'\" | ForEach-Object {Get-Process -Id $_.ProcessId}; "+
  (close?"foreach($i in $p){[void]$i.CloseMainWindow()}":"@($p | Where-Object {$_.MainWindowHandle -ne 0}) | ForEach-Object {$_.Id}")
], {encoding:'utf8', windowsHide:true}).trim();
try {
 const menu=await app.firstWindow();
 const opened=app.waitForEvent('window');await menu.locator('.campaign-open').first().click();
 const page=await opened;await page.locator('#return-main-menu').waitFor({timeout:45000});
 const launch=page.locator('[data-extension-id="org.perspectivevtt.transcription"]');
 const shot=async n=>{await page.screenshot({path:join(shots,n+'.png')});};
 const expand=async()=>{if(!await page.locator('#extensions-dropdown').isVisible())await page.locator('#extensions-toggle').click();};
 const settings=async()=>{await expand();await page.locator('#open-extensions').click();};
 const toggle=page.getByRole('switch',{name:'Реплика'});
 await settings();await toggle.waitFor();assert.equal(await toggle.getAttribute('aria-checked'),'false');
 await page.locator('#extensions-list[aria-busy]').waitFor({state:'detached'});
 await shot('01-off');await toggle.click();await page.getByRole('switch',{name:'Реплика',checked:true}).waitFor();await shot('02-on');
 await page.locator('#close-extensions').click();await expand();await launch.hover();
 await page.locator('#extension-tooltip').filter({hasText:'Реплика'}).waitFor();
 assert.equal(await page.locator('#extension-launchers [aria-label="Реплика"]').count(),1);
 assert.equal(await page.locator('.header-left [aria-label="Реплика"]').count(),0);
 await shot('03-microphone');
 assert.equal(child(),'');
 await launch.click();
 let id='';
 for(let i=0;i<8 && !id;i++){await page.waitForTimeout(500);id=child();}
 assert.match(id,/^\d+$/);console.log('PANEL',id);
 await expand();await launch.click();await page.waitForTimeout(450);assert.equal(child(),id);
 await settings();await toggle.click();await page.locator('#close-extensions').click();await expand();
 assert.equal(await launch.count(),0);await shot('04-off-again');
 assert.equal(child(),id);
 console.log('Transcription panel smoke passed');
}finally{
 try{child(true);}finally{await app.close();}
}

