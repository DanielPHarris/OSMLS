/** Arguments of a server action come from the browser, whatever their types say. */
export const keysFrom = (given: unknown): string[] => (Array.isArray(given) ? given.map(String) : []);
export const ordersFrom = (given: unknown): string[][] => (Array.isArray(given) ? given.slice(0, 50).map(keysFrom) : []);
