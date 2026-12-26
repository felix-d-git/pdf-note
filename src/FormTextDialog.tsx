import { useRef, useState } from "react";
import { T } from "./i18n";
import { Dialog, FIELD } from "./ui";

/** „Formular aus Text“: Aufbau tippen → neue Seite mit Feldern. Bei Fehler bleibt der Dialog samt Text offen. */
export function FormTextDialog({ error, onCreate, onClose }: {
  error?: string; onCreate: (text: string) => Promise<boolean>; onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [failed, setFailed] = useState(false);
  /** nie zweimal gleichzeitig (Doppelklick → Formular doppelt) */
  const busy = useRef(false);
  const create = async () => {
    if (busy.current || !text.trim()) return;
    busy.current = true;
    setFailed(false);
    const ok = await onCreate(text);
    busy.current = false;
    if (ok) onClose();
    else setFailed(true);
  };
  return (
    <Dialog title={T.formText} ok={T.formTextCreate} okKeys="Ctrl+Enter" wide onOk={() => void create()} onCancel={onClose}>
      <div id="form-text-help" className="text-ink-2">{T.formTextSyntax}</div>
      <textarea autoFocus aria-label={T.formTextLabel} aria-describedby="form-text-help" spellCheck={false} rows={14}
        className={FIELD + " resize-y font-mono"} value={text}
        onChange={(e) => {
          setText(e.target.value);
          setFailed(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void create();
          }
        }} />
      {failed && error && <div role="alert" className="text-red-400">{error}</div>}
    </Dialog>
  );
}
