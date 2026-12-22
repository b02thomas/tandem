// CONTRACTS §22, shared by the Updates page and the fake adapter: the areas in Mission Control order, and the id of
// the one card an update's follow-up prepares (brain/src/tandem_brain/updates.py `act`: "upd-" + slug of the id).
export const AREAS = ['system', 'newsletter', 'health', 'fitness', 'finance', 'agents'];
export const updateCardId = (id) => 'upd-' + String(id).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60);
