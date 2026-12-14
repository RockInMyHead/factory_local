const path = require('path');
const fs = require('fs');

function pathToFileURL(p) {
  // На Windows нужно преобразовать C:\... в file:///C:/...
  const resolved = path.resolve(p);
  if (process.platform === 'win32') {
    // C:\path\to\file -> file:///C:/path/to/file
    return 'file:///' + resolved.replace(/\\/g, '/');
  }
  return 'file://' + resolved;
}

async function main() {
  try {
    const candidates = [
      // packaged app: resources/bootloader.cjs + resources/server-node-modules
      path.join(__dirname, 'server-node-modules'),
      // repo root dev: bootloader.cjs + server
      path.join(__dirname, 'server'),
      // desktop dev: desktop/bootloader.cjs + ../server
      path.join(__dirname, '..', 'server'),
    ];
    const serverDir = candidates.find((candidate) => fs.existsSync(path.join(candidate, 'src', 'index.js'))) || candidates[0];
    const serverScript = path.join(serverDir, 'src', 'index.js');
    const serverScriptURL = pathToFileURL(serverScript);

    console.log(`[bootloader] platform=${process.platform}`);
    console.log(`[bootloader] __dirname=${__dirname}`);
    console.log(`[bootloader] candidates=${JSON.stringify(candidates)}`);
    console.log(`[bootloader] serverDir=${serverDir}`);
    console.log(`[bootloader] serverScript=${serverScript}`);
    console.log(`[bootloader] serverScriptURL=${serverScriptURL}`);

    if (!fs.existsSync(serverScript)) {
      console.error(`[bootloader] FILE DOES NOT EXIST: ${serverScript}`);
      // Пробуем перечислить содержимое serverDir и __dirname
      try {
        const dirContents = fs.readdirSync(serverDir);
        console.error(`[bootloader] serverDir contents: ${JSON.stringify(dirContents)}`);
      } catch (e) {
        console.error(`[bootloader] cannot read serverDir: ${e.message}`);
      }
      try {
        const resContents = fs.readdirSync(__dirname);
        console.error(`[bootloader] __dirname contents: ${JSON.stringify(resContents)}`);
      } catch (e) {
        console.error(`[bootloader] cannot read __dirname: ${e.message}`);
      }
      process.exit(1);
      return;
    }

    console.log(`[bootloader] file exists, importing...`);

    // Меняем cwd на serverDir, чтобы все относительные пути в сервере работали
    process.chdir(serverDir);
    console.log(`[bootloader] changed cwd to: ${process.cwd()}`);

    await import(serverScriptURL);

    console.log(`[bootloader] server module loaded successfully`);
  } catch (err) {
    console.error(`[bootloader] FAILED to load server:`);
    if (err && err.stack) {
      console.error(err.stack);
    } else {
      console.error(err);
    }
    process.exit(1);
  }
}

main();
