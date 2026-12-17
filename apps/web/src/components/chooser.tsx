import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { strToU8, zipSync } from "fflate";
import { agentIds, agents, targets, type Target } from "@rigstead/core/catalog";
import { createCommandFor } from "@rigstead/core/command";
import { generateProject } from "@rigstead/core/generate";
import { publicUrl, validateSetup } from "@rigstead/core/setup";
import {
  candidateOf,
  defaultDraft,
  encodeDraft,
  parseDraft,
  switchAgent,
  type Draft,
} from "../lib/url-state";
import "./chooser.css";

const targetCopy: Record<Target, { title: string; text: string }> = {
  docker: {
    title: "Docker on this computer",
    text: "Run it locally. You open it at localhost.",
  },
  coolify: {
    title: "Coolify",
    text: "Run it on your server, open at your domain.",
  },
};

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    area.remove();
    return copied;
  }
}

interface TextFieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly hint: string;
  readonly error: string | undefined;
  readonly placeholder?: string;
  readonly inputMode?: "numeric";
  readonly autoComplete?: string;
  readonly onInput: (value: string) => void;
}

function TextField(props: TextFieldProps) {
  const noteId = `${props.id}-note`;
  return (
    <div class="field">
      <label class="field-label" for={props.id}>
        {props.label}
      </label>
      <input
        id={props.id}
        class="text-input"
        type="text"
        value={props.value}
        placeholder={props.placeholder}
        inputMode={props.inputMode}
        autoComplete={props.autoComplete}
        aria-invalid={props.error !== undefined}
        aria-describedby={noteId}
        onInput={(event) => props.onInput((event.target as HTMLInputElement).value)}
      />
      <p id={noteId} class={`field-note${props.error !== undefined ? " field-note-error" : ""}`}>
        {props.error ?? props.hint}
      </p>
    </div>
  );
}

export function Chooser() {
  const [draft, setDraft] = useState<Draft>(() => defaultDraft());
  const [customKey, setCustomKey] = useState("");
  const [selectedPath, setSelectedPath] = useState("rigstead.yaml");
  const [copied, setCopied] = useState("");
  const copyTimer = useRef<number | undefined>(undefined);

  const urlSynced = useRef(false);

  // The first render matches the server HTML, then choices from a shared
  // link replace the defaults.
  useEffect(() => {
    setDraft(parseDraft(window.location.search));
  }, []);

  useEffect(() => {
    if (!urlSynced.current) {
      urlSynced.current = true;
      return;
    }
    const query = encodeDraft(draft);
    const url = query === "" ? window.location.pathname : `${window.location.pathname}?${query}`;
    window.history.replaceState(null, "", url);
  }, [draft]);

  useEffect(() => {
    const onPop = () => setDraft(parseDraft(window.location.search));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const validation = useMemo(() => validateSetup(candidateOf(draft)), [draft]);
  const setup = validation.setup;
  const files = useMemo(() => (setup === undefined ? [] : generateProject(setup)), [setup]);
  const selectedFile = files.find((file) => file.path === selectedPath) ?? files[0];
  const agent = agents[draft.agent];
  const errors = validation.fieldErrors;

  const announce = (text: string) => {
    setCopied(text);
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(""), 2500);
  };

  const copy = async (text: string, label: string) => {
    if (await copyText(text)) announce(label);
  };

  const toggleValue = (values: ReadonlyArray<string>, value: string) =>
    values.includes(value) ? values.filter((item) => item !== value) : [...values, value];

  const addCustomKey = () => {
    const name = customKey.trim();
    if (name === "" || draft.keys.includes(name)) return;
    setDraft({ ...draft, keys: [...draft.keys, name] });
    setCustomKey("");
  };

  const downloadZip = () => {
    if (setup === undefined) return;
    const entries = Object.fromEntries(files.map((file) => [file.path, strToU8(file.content)]));
    const blob = new Blob([zipSync(entries, { level: 0 })], { type: "application/zip" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${setup.name}.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div class="chooser">
      <form class="chooser-form" onSubmit={(event) => event.preventDefault()}>
        <fieldset class="choice-group">
          <legend class="choice-title">Which agent?</legend>
          <div class="option-row">
            {agentIds.map((id) => (
              <label class="option-card" key={id}>
                <input
                  type="radio"
                  name="agent"
                  value={id}
                  checked={draft.agent === id}
                  onChange={() => setDraft(switchAgent(draft, id))}
                />
                <span class="option-name">{agents[id].name}</span>
                <span class="option-text">{agents[id].summary}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset class="choice-group">
          <legend class="choice-title">Where does it run?</legend>
          <div class="option-row">
            {targets.map((id) => (
              <label class="option-card" key={id}>
                <input
                  type="radio"
                  name="target"
                  value={id}
                  checked={draft.target === id}
                  onChange={() => setDraft({ ...draft, target: id })}
                />
                <span class="option-name">{targetCopy[id].title}</span>
                <span class="option-text">{targetCopy[id].text}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <TextField
          id="setup-name"
          label="Name"
          value={draft.name}
          hint="Your project folder gets this name."
          error={errors.name}
          placeholder="my-agent"
          autoComplete="off"
          onInput={(value) => setDraft({ ...draft, name: value })}
        />

        {draft.target === "coolify" ? (
          <TextField
            id="setup-domain"
            label="Domain"
            value={draft.domain}
            hint="Coolify shows your agent at this address."
            error={errors.domain}
            placeholder="agent.example.com"
            autoComplete="off"
            onInput={(value) => setDraft({ ...draft, domain: value })}
          />
        ) : (
          <TextField
            id="setup-port"
            label="Port on this computer (optional)"
            value={draft.port}
            hint={`Leave empty to use ${agent.port}.`}
            error={errors.port}
            placeholder={String(agent.port)}
            inputMode="numeric"
            autoComplete="off"
            onInput={(value) => setDraft({ ...draft, port: value })}
          />
        )}

        {agent.tools.length > 0 && (
          <fieldset class="choice-group">
            <legend class="choice-title">Extra tools</legend>
            <p class="choice-hint">
              The {agent.name} image does not include these, so rigstead adds the ones you pick.
            </p>
            <div class="check-list">
              {agent.tools.map((pack) => (
                <label class="check-row" key={pack.id}>
                  <input
                    type="checkbox"
                    checked={draft.tools.includes(pack.id)}
                    onChange={() =>
                      setDraft({ ...draft, tools: toggleValue(draft.tools, pack.id) })
                    }
                  />
                  <span>
                    <span class="check-name">{pack.label}</span>
                    <span class="option-text">{pack.description}</span>
                  </span>
                </label>
              ))}
            </div>
            {errors.tools !== undefined && (
              <p class="field-note field-note-error">{errors.tools}</p>
            )}
          </fieldset>
        )}

        <fieldset class="choice-group">
          <legend class="choice-title">Keys you will add</legend>
          <p class="choice-hint">
            Tick the keys you will fill in on your own computer. This page only handles key names,
            never the keys themselves.
          </p>
          <div class="check-list">
            {agent.keys.map((key) => (
              <label class="check-row" key={key.name}>
                <input
                  type="checkbox"
                  checked={draft.keys.includes(key.name)}
                  onChange={() => setDraft({ ...draft, keys: toggleValue(draft.keys, key.name) })}
                />
                <span>
                  <span class="check-name">{key.label}</span>
                  <span class="option-text">
                    <code>{key.name}</code>
                  </span>
                </span>
              </label>
            ))}
          </div>
          <div class="custom-keys">
            {draft.keys
              .filter((name) => !agent.keys.some((key) => key.name === name))
              .map((name) => (
                <span class="key-chip" key={name}>
                  <code>{name}</code>
                  <button
                    type="button"
                    class="chip-remove"
                    aria-label={`Remove ${name}`}
                    onClick={() =>
                      setDraft({ ...draft, keys: draft.keys.filter((key) => key !== name) })
                    }
                  >
                    Remove
                  </button>
                </span>
              ))}
          </div>
          <div class="custom-key-row">
            <label class="sr-only" for="custom-key">
              Name for your own key
            </label>
            <input
              id="custom-key"
              class="text-input"
              type="text"
              value={customKey}
              placeholder="MY_OWN_KEY"
              autoComplete="off"
              aria-invalid={errors.keys !== undefined}
              aria-describedby="custom-key-note"
              onInput={(event) => setCustomKey((event.target as HTMLInputElement).value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addCustomKey();
                }
              }}
            />
            <button type="button" class="btn" onClick={addCustomKey}>
              Add key name
            </button>
          </div>
          <p
            id="custom-key-note"
            class={`field-note${errors.keys !== undefined ? " field-note-error" : ""}`}
          >
            {errors.keys ??
              "Names only. You add the real values to .env on your computer, never here."}
          </p>
        </fieldset>
      </form>

      <aside class="preview" aria-label="Preview of your setup">
        <div class="preview-section">
          <h3 class="preview-title">Command</h3>
          {setup !== undefined ? (
            <>
              <pre class="command-box">
                <code>{createCommandFor(setup)}</code>
              </pre>
              <div class="preview-actions">
                <button
                  type="button"
                  class="btn btn-primary"
                  onClick={() => copy(createCommandFor(setup), "Command copied")}
                >
                  Copy command
                </button>
                <button type="button" class="btn" onClick={downloadZip}>
                  Download .zip
                </button>
              </div>
              <p class="preview-note">
                Opens at <code>{publicUrl(setup)}</code> once it is running.
              </p>
            </>
          ) : (
            <>
              <p class="preview-empty">Fix the highlighted fields to see the command here.</p>
              {validation.message !== undefined && (
                <p class="field-note field-note-error">{validation.message}</p>
              )}
            </>
          )}
        </div>

        <div class="preview-section">
          <h3 class="preview-title">Files</h3>
          {setup !== undefined && selectedFile !== undefined ? (
            <>
              <div class="file-list" role="group" aria-label="Generated files">
                {files.map((file) => (
                  <button
                    type="button"
                    key={file.path}
                    class="file-chip"
                    aria-pressed={selectedFile.path === file.path}
                    onClick={() => setSelectedPath(file.path)}
                  >
                    {file.path}
                  </button>
                ))}
              </div>
              <div class="file-head">
                <code class="file-path">{selectedFile.path}</code>
                <button
                  type="button"
                  class="btn btn-small"
                  onClick={() => copy(selectedFile.content, "File copied")}
                >
                  Copy file
                </button>
              </div>
              <pre class="file-content">
                <code>{selectedFile.content}</code>
              </pre>
            </>
          ) : (
            <p class="preview-empty">The files appear here once the choices are valid.</p>
          )}
          <p class="preview-note">
            These files are made from your choices above. Real key values go into .env on your
            computer after you download or copy them, never on this page.
          </p>
        </div>
        <p class="sr-only" role="status">
          {copied}
        </p>
      </aside>
    </div>
  );
}
