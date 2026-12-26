import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { agentIds, agents, targets, type AgentId, type Target } from "@rigstead/core/catalog";
import { isKeyName, validateSetup } from "@rigstead/core/setup";
import { SetupPreview } from "./setup-preview";
import {
  candidateOf,
  defaultDraft,
  encodeDraft,
  parseDraft,
  switchAgent,
  type Draft,
} from "../lib/url-state";
import "./chooser.css";

const agentCopy: Record<AgentId, string> = {
  hermes: "Personal assistant",
  opencode: "Coding agent",
};

const targetCopy: Record<Target, { title: string; text: string }> = {
  docker: { title: "Docker", text: "This computer" },
  coolify: { title: "Coolify", text: "Your server" },
};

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
        autoCapitalize="none"
        spellcheck={false}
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

function useSharedDraft() {
  const [draft, setDraft] = useState<Draft>(() => defaultDraft());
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

  return { draft, setDraft };
}

interface DraftProps {
  readonly draft: Draft;
  readonly setDraft: (draft: Draft) => void;
}

function Choices({ draft, setDraft }: DraftProps) {
  return (
    <>
      <fieldset class="choice-group">
        <legend class="choice-title">Which agent?</legend>
        <div class="option-row">
          {agentIds.map((id) => (
            <label class="option-card" key={id} title={agents[id].summary}>
              <input
                type="radio"
                name="agent"
                value={id}
                checked={draft.agent === id}
                onChange={() => setDraft(switchAgent(draft, id))}
              />
              <span class="option-name">{agents[id].name}</span>
              <span class="option-text">{agentCopy[id]}</span>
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
    </>
  );
}

function toggleValue(values: ReadonlyArray<string>, value: string) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

function ToolPacks({ draft, setDraft }: DraftProps) {
  const agent = agents[draft.agent];
  if (agent.tools.length === 0) return null;

  return (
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
              onChange={() => setDraft({ ...draft, tools: toggleValue(draft.tools, pack.id) })}
            />
            <span>
              <span class="check-name">{pack.label}</span>
              <span class="option-text">{pack.description}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function KeyNames({ draft, setDraft }: DraftProps) {
  const agent = agents[draft.agent];
  const [customKey, setCustomKey] = useState("");
  const name = customKey.trim();
  const invalid = name !== "" && !isKeyName(name);
  const duplicate = draft.keys.includes(name);
  const addCustomKey = () => {
    if (!name || invalid || duplicate) return;
    setDraft({ ...draft, keys: [...draft.keys, name] });
    setCustomKey("");
  };

  return (
    <fieldset class="choice-group">
      <legend class="choice-title">Keys you will add</legend>
      <p class="choice-hint">
        Choose names only. Fill in the values locally in <code>.env</code>.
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
          spellcheck={false}
          autoCapitalize="characters"
          aria-invalid={invalid || duplicate}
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
        class={`field-note${invalid || duplicate ? " field-note-error" : ""}`}
      >
        {duplicate
          ? "This name is already selected."
          : "Start with a capital letter. Use capital letters, numbers and underscores."}
      </p>
    </fieldset>
  );
}

export function Chooser() {
  const { draft, setDraft } = useSharedDraft();
  const {
    setup,
    fieldErrors: errors,
    message,
  } = useMemo(() => validateSetup(candidateOf(draft)), [draft]);
  const local = draft.target === "docker";
  const settingsError = errors.name ?? errors.port ?? errors.tools ?? errors.keys;
  const settings = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (settingsError && settings.current) settings.current.open = true;
  }, [settingsError]);

  return (
    <form class="chooser" onSubmit={(event) => event.preventDefault()}>
      <Choices draft={draft} setDraft={setDraft} />
      {!local && (
        <>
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
          <p class="choice-hint">
            <a href="/coolify/">Coolify support</a> is experimental and hasn’t been tested on a live
            server.
          </p>
        </>
      )}
      {setup && <SetupPreview setup={setup} />}
      {!setup && !errors.domain && (
        <p class="preview-empty" role="status">
          {settingsError ? "Check the highlighted project settings to see the command." : message}
        </p>
      )}
      <details ref={settings}>
        <summary>
          Project settings{agents[draft.agent].tools.length > 0 ? ", tools" : ""} &amp; key names
        </summary>
        <div class="settings">
          <TextField
            id="setup-name"
            label="Project name"
            value={draft.name}
            hint="Your project folder gets this name."
            error={errors.name}
            placeholder="my-agent"
            autoComplete="off"
            onInput={(value) => setDraft({ ...draft, name: value })}
          />
          {local && (
            <TextField
              id="setup-port"
              label="Local port (optional)"
              value={draft.port}
              hint={`Leave empty to use ${agents[draft.agent].port}.`}
              error={errors.port}
              placeholder={String(agents[draft.agent].port)}
              inputMode="numeric"
              autoComplete="off"
              onInput={(value) => setDraft({ ...draft, port: value })}
            />
          )}
          <ToolPacks draft={draft} setDraft={setDraft} />
          <KeyNames draft={draft} setDraft={setDraft} />
          {setup && (
            <a class="review-command" href="#command">
              Review command ↑
            </a>
          )}
        </div>
      </details>
    </form>
  );
}
