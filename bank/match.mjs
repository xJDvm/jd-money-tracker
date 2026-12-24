// Busca a una persona por como la nombras. Lo usan el equipo del banco y la app.
const words = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** Cada palabra dicha debe ser el inicio de una palabra distinta del nombre. Un nombre idéntico gana a los parecidos.
 *  Lo idéntico ignora los espacios: al dictar, "yoahorro" puede llegar como "yo ahorro". */
export function matchPeople(query, people) {
  const q = words(query);
  if (!q.length) return [];
  const names = (p) => [p.name, ...(p.aliases ?? [])].map(words);
  const exact = people.filter((p) => names(p).some((n) => n.join("") === q.join("")));
  if (exact.length) return exact;
  return people.filter((p) => names(p).some((n) => {
    const left = [...n];
    return q.every((w) => {
      const at = left.findIndex((x) => x === w || (w.length >= 2 && x.startsWith(w)));
      if (at < 0) return false;
      left.splice(at, 1);
      return true;
    });
  }));
}
