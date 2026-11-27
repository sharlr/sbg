export const initials = (s: string) => s.split(/[\s@._-]+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase() || '?';

/** Round avatar: the uploaded picture, else the person's initials. */
export function Avatar({ name, src }: { name: string; src?: string | null }) {
  return src ? <img className="u-avatar" src={src} alt="" /> : <span className="u-avatar">{initials(name)}</span>;
}