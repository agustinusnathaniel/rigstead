import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { strToU8, zipSync } from "fflate";
import { createCommandFor } from "@rigstead/core/command";
import { generateProject, type ProjectFile } from "@rigstead/core/generate";
import { publicUrl, setupFileName, type Setup } from "@rigstead/core/setup";

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    const previous = document.activeElement;
    document.body.appendChild(area);
    area.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      area.remove();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    }
  }
}

function CopyButton({ text, file = false }: { text: string; file?: boolean }) {
  const [feedback, setFeedback] = useState("");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    const success = await copyText(text);
    setFeedback(success ? "Copied" : "Copy failed");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setFeedback(""), 2500);
  };
  const label = file ? "Copy file" : "Copy command";
  return (
    <button type="button" class={file ? "btn btn-small" : "btn btn-primary"} onClick={copy}>
      <span aria-live="polite">{feedback || label}</span>
    </button>
  );
}

function downloadZip(files: ReadonlyArray<ProjectFile>, name: string) {
  const entries = Object.fromEntries(files.map((file) => [file.path, strToU8(file.content)]));
  const blob = new Blob([zipSync(entries, { level: 0 })], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}.zip`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function GeneratedFiles({ files }: { files: ReadonlyArray<ProjectFile> }) {
  const [selectedPath, setSelectedPath] = useState(setupFileName);
  const selected = files.find((file) => file.path === selectedPath) ?? files[0];
  return (
    <details>
      <summary>Inspect generated files ({files.length})</summary>
      <div class="file-list" role="group" aria-label="Generated files">
        {files.map((file) => (
          <button
            type="button"
            key={file.path}
            class="file-chip"
            aria-pressed={selected.path === file.path}
            onClick={() => setSelectedPath(file.path)}
          >
            {file.path}
          </button>
        ))}
      </div>
      <div class="file-head">
        <code>{selected.path}</code>
        <CopyButton key={selected.content} file text={selected.content} />
      </div>
      <pre class="file-content" tabIndex={0} aria-label={selected.path}>
        <code>{selected.content}</code>
      </pre>
    </details>
  );
}

export function SetupPreview({ setup }: { setup: Setup }) {
  const command = createCommandFor(setup);
  const files = useMemo(() => generateProject(setup), [setup]);
  return (
    <>
      <section class="preview" aria-label="Create command">
        <pre id="command" class="command-box" tabIndex={0}>
          <code>{command}</code>
        </pre>
        <div class="preview-actions">
          <CopyButton key={command} text={command} />
          <button type="button" class="btn" onClick={() => downloadZip(files, setup.name)}>
            Download .zip
          </button>
        </div>
        <p class="preview-note">
          Opens at <code>{publicUrl(setup)}</code> once it’s running.
        </p>
      </section>
      <GeneratedFiles files={files} />
    </>
  );
}
