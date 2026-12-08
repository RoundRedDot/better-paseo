import { describe, expect, it } from "vitest";
import { launches, shellOpenCommand, type PathEntry } from "../../server/open-path";

const file = (mode = 0o644): PathEntry => ({ isDirectory: () => false, isFile: () => true, mode });
const folder: PathEntry = { isDirectory: () => true, isFile: () => false, mode: 0o755 };

describe("path press shell command", () => {
  it("opens a file in its default app and a folder in Finder on macOS", () => {
    expect(shellOpenCommand("darwin", "/repo/README.md", file())).toEqual({ command: "open", args: ["/repo/README.md"] });
    expect(shellOpenCommand("darwin", "/repo/src", folder)).toEqual({ command: "open", args: ["/repo/src"] });
  });

  it("only reveals what opening would launch: apps, scripts, executables", () => {
    for (const [target, entry] of [
      ["/Applications/Paseo.app", folder],
      ["/Applications/Paseo.app/", folder],
      ["/repo/run.command", file()],
      ["/repo/deploy.sh", file()],
      ["/repo/tool.py", file()],
      ["/repo/bin/paseo", file(0o755)],
    ] as const) {
      expect(launches(target, entry)).toBe(true);
      expect(shellOpenCommand("darwin", target, entry)).toEqual({ command: "open", args: ["-R", target] });
    }
    expect(launches("/repo/bin", folder)).toBe(false);
    expect(shellOpenCommand("darwin", "/repo/notes.md", folder, "/repo/Tool.app")).toEqual({ command: "open", args: ["-R", "/repo/notes.md"] });
  });

  it("keeps the file manager on Windows and the containing directory elsewhere", () => {
    expect(shellOpenCommand("win32", "C:\\repo\\a.ts", file())).toEqual({ command: "explorer.exe", args: ["/select,C:\\repo\\a.ts"], windowsVerbatimArguments: true });
    expect(shellOpenCommand("linux", "/repo/a.ts", file())).toEqual({ command: "xdg-open", args: ["/repo"] });
  });

  it.each(["C:/repo/a.ts", "C:\\repo/a.ts"])("uses Windows separators when selecting %s in Explorer", (target) => {
    expect(shellOpenCommand("win32", target, file())).toEqual({
      command: "explorer.exe", args: ["/select,C:\\repo\\a.ts"], windowsVerbatimArguments: true,
    });
  });

  it("uses Windows separators when opening a folder in Explorer", () => {
    expect(shellOpenCommand("win32", "C:/repo/src", folder)).toEqual({
      command: "explorer.exe", args: ["C:\\repo\\src"], windowsVerbatimArguments: true,
    });
  });

  it.each(["exe", "com", "bat", "cmd", "ps1", "msi", "msp", "scr"])("recognises Windows .%s files without a Unix execute bit", (extension) => {
    expect(launches(`C:\\repo\\setup.${extension.toUpperCase()}`, file(0o644), "win32")).toBe(true);
    expect(launches(`/repo/setup.${extension}`, file(0o644), "linux")).toBe(false);
  });

  it("selects the target in its containing folder when forceReveal is requested", () => {
    expect(shellOpenCommand("darwin", "/repo/README.md", file(), "/repo/README.md", true)).toEqual({ command: "open", args: ["-R", "/repo/README.md"] });
    expect(shellOpenCommand("darwin", "/repo/src", folder, "/repo/src", true)).toEqual({ command: "open", args: ["-R", "/repo/src"] });
    expect(shellOpenCommand("win32", "C:/repo/README.md", file(), "C:/repo/README.md", true)).toEqual({
      command: "explorer.exe", args: ["/select,C:\\repo\\README.md"], windowsVerbatimArguments: true,
    });
    expect(shellOpenCommand("win32", "C:/repo/src", folder, "C:/repo/src", true)).toEqual({
      command: "explorer.exe", args: ["/select,C:\\repo\\src"], windowsVerbatimArguments: true,
    });
    expect(shellOpenCommand("linux", "/repo/README.md", file(), "/repo/README.md", true)).toEqual({ command: "xdg-open", args: ["/repo"] });
    expect(shellOpenCommand("linux", "/repo/src", folder, "/repo/src", true)).toEqual({ command: "xdg-open", args: ["/repo"] });
  });
});
