export type Fields = ReadonlyArray<string>;

export function filterAll(source: unknown, fields: Fields): any;

export function filterObject(object: unknown, fields: Fields): any;

export function filterObjects(objects: unknown, fields: Fields): any;
