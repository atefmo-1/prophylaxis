// Saving a copy of your reviews and practice as a file, and opening one, here or on another device (library/backup.ts).
import { useRef, useState } from "react";
import { copyName, makeCopy, openCopy } from "../library/backup";

/** Opens a saved copy, then starts the page again with what it holds. */
function useOpenCopy() {
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  const picker = (
    <input
      ref={input}
      type="file"
      hidden
      aria-label="A saved copy"
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        setNote("Opening it…");
        openCopy(file).then(
          () => location.reload(),
          (err: Error) => setNote(err.message || "This browser couldn't save what's in it."),
        );
      }}
    />
  );
  return { picker, note, pick: () => input.current?.click() };
}

/** In the player menu. */
export function BackupItems() {
  const { picker, note, pick } = useOpenCopy();
  const [saving, setSaving] = useState("");
  const save = async () => {
    setSaving("Making the file…");
    try {
      const url = URL.createObjectURL(await makeCopy());
      const a = document.createElement("a");
      a.href = url;
      a.download = copyName();
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setSaving("Saved to your downloads.");
    } catch {
      setSaving("This browser couldn't make the file.");
    }
  };
  return (
    <>
      <button type="button" onClick={save}>
        Save a copy of my games
        <span className="me-note" role="status">
          {saving || "One file with your reviews and practice, to keep safe or to open on another device."}
        </span>
      </button>
      <button type="button" onClick={pick}>
        Open a saved copy
        <span className="me-note" role="status">
          {note || "Adds what's in it to what you have here."}
        </span>
      </button>
      {picker}
    </>
  );
}

/** On the first screen, for someone coming from another device. */
export function HaveCopy() {
  const { picker, note, pick } = useOpenCopy();
  return (
    <p className="start-ext">
      Used Prophylaxis on another device?{" "}
      <button type="button" onClick={pick}>
        Open a saved copy
      </button>{" "}
      of your games. <span role="status">{note}</span>
      {picker}
    </p>
  );
}
