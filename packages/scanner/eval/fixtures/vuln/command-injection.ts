// EXPECT: spectre.command-injection
import { exec, execSync } from "child_process";

export function untar(archivePath: string) {
  exec(`tar -xzf ${archivePath}`, () => {});
}

export function listDir(userDir: string) {
  return execSync(`ls -la ${userDir}`).toString();
}
