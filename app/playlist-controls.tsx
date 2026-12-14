"use client";

import { ChevronDown, ListVideo, Search, SlidersHorizontal, X } from "lucide-react";
import { useState } from "react";
import { clipSources, type Clip } from "@/lib/projection";
import { compareNames, defaultSettings, filterPlaylist, platforms, playlistSorts, sameSettings, type PlaylistSettings } from "@/lib/playlist";

type SettingsProps = {
  settings: PlaylistSettings;
  canControl: boolean;
  saving: boolean;
  save: (settings: PlaylistSettings) => void;
};

const statuses = { played: "Déjà lancées", unplayed: "Jamais lancées" };

function Choice({ label, value, options, placeholder, onChange, disabled }: {
  label: string;
  value: string;
  options: Record<string, string>;
  placeholder?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return <span className="playlist-choice">
    <select aria-label={label} title={options[value] || placeholder} disabled={disabled}
      value={value} onChange={event => onChange(event.target.value)}>
      {placeholder && <option value="">{placeholder}</option>}
      {Object.entries(options).map(([key, text]) => <option value={key} key={key}>{text}</option>)}
    </select>
    <ChevronDown size={16} aria-hidden="true"/>
  </span>;
}

export function PlaylistTools({ settings, canControl, saving, save, open, first, playFirst }: SettingsProps & {
  open: () => void;
  first?: Clip;
  playFirst: (clip: Clip) => void;
}) {
  const { query, channel, by, platform, source, status, sort } = settings;
  const labels = [query && "« " + query + " »", channel, by, platform && platforms[platform],
    source && clipSources[source], status && statuses[status]].filter(Boolean);
  return <div className="playlist-tools" data-deposit-control>
    <Choice label="Ordre de lecture du salon" options={playlistSorts} value={sort} disabled={!canControl || saving}
      onChange={value => save({ ...settings, sort: value as PlaylistSettings["sort"] })}/>
    <button className="playlist-filter" type="button" aria-haspopup="dialog" disabled={saving}
      title={labels.join(" · ") || "Rechercher et filtrer la playlist"} data-active={labels.length > 0 || undefined} onClick={open}>
      <SlidersHorizontal size={15}/> Filtres{labels.length ? " (" + labels.length + ")" : ""}
    </button>
    {canControl && labels.length > 0 && <button className="icon-btn" type="button" disabled={saving}
      aria-label="Effacer les filtres" title="Effacer les filtres" onClick={() => save({ ...defaultSettings, sort })}><X size={16}/></button>}
    {canControl && first && <button type="button" className="icon-btn play-selection"
      aria-label="Lire la sélection depuis le début" title={"Lire depuis le début · " + first.title}
      disabled={saving} onClick={() => playFirst(first)}><ListVideo size={19}/></button>}
  </div>;
}

function options(names: (string | undefined)[]) {
  const unique = [...new Set(names.filter((name): name is string => !!name))].sort(compareNames);
  return Object.fromEntries(unique.map(name => [name, name]));
}

export function PlaylistFilters({ settings, clips, canControl, saving, save, error }: SettingsProps & {
  clips: Clip[]; error: string;
}) {
  const [edit, setEdit] = useState<{ base: PlaylistSettings; draft: PlaylistSettings }>();
  const draft = canControl ? edit?.draft ?? settings : settings;
  const changed = canControl && edit && !sameSettings(edit.base, settings);
  const count = filterPlaylist(clips, draft).length;
  function change(patch: Partial<PlaylistSettings>) {
    setEdit({ base: edit?.base ?? settings, draft: { ...draft, ...patch } });
  }
  function select(key: Exclude<keyof PlaylistSettings, "query">, label: string, values: Record<string, string>, placeholder?: string) {
    return <label>{label}<Choice label={label} options={values} placeholder={placeholder} value={draft[key]}
      onChange={value => change({ [key]: value })}/></label>;
  }
  return <form className="playlist-filters" onSubmit={event => {
    event.preventDefault();
    if (canControl && !saving && !changed) save(draft);
  }}>
    <p>{canControl ? "Le salon et l’extension suivront cette sélection." : "Seul l’hôte peut modifier la sélection."}</p>
    <fieldset disabled={!canControl || saving}>
      <label className="playlist-search">
        <span className="sr-only">Rechercher dans la playlist</span>
        <Search aria-hidden="true" size={18}/>
        <input type="search" value={draft.query} autoComplete="off" maxLength={100} placeholder="Titre, chaîne ou pseudo"
          onChange={event => change({ query: event.target.value })}/>
      </label>
      {select("sort", "Ordre de lecture", playlistSorts)}
      {select("channel", "Chaîne", options([...clips.map(clip => clip.channel), draft.channel]), "Toutes les chaînes")}
      {select("by", "Ajouté par", options([...clips.map(clip => clip.by), draft.by]), "Tout le monde")}
      {select("status", "Lecture", statuses, "Toutes les vidéos")}
      {select("platform", "Plateforme", platforms, "Toutes les plateformes")}
      {select("source", "Provenance", clipSources, "Toutes les provenances")}
    </fieldset>
    <div className="playlist-match">
      <span role="status">{count} vidéo{count === 1 ? "" : "s"} sur {clips.length}</span>
      {canControl && <button type="button" disabled={saving || sameSettings(draft, defaultSettings)}
        onClick={() => change(defaultSettings)}>Réinitialiser</button>}
    </div>
    {changed && !saving ? <div className="playlist-conflict" role="alert">La sélection du salon a changé.
      <button type="button" className="button secondary" onClick={() => setEdit(undefined)}>Actualiser</button>
    </div> : <>
      {error && <p role="alert" className="dialog-error">{error}</p>}
      {canControl && <button className="button primary" type="submit" disabled={saving}>{saving ? "Enregistrement…" : "Appliquer au salon"}</button>}
    </>}
  </form>;
}
