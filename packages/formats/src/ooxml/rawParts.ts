/**
 * XML parts of a package that is changed in place: read into a DOM, changed,
 * and written back with everything else in them untouched.
 *
 * The package-owned xmldom does both in every environment: browsers differ in
 * how they write XML, and a part nobody changed should come out the same.
 */

import { DOMParser as XmldomDOMParser, XMLSerializer as XmldomXMLSerializer } from '@xmldom/xmldom';
import { getPartBinary } from './reader.js';
import type { OoxmlPackage } from './types.js';

export interface RawPart {
  text: string;
  doc: Document;
}

export function parsePart(text: string, format: string): Document {
  const doc = new XmldomDOMParser().parseFromString(text, 'application/xml') as unknown as Document;
  const errors = doc.getElementsByTagName('parsererror');
  if (errors.length > 0) {
    throw new Error(`Invalid ${format} XML part: ${errors[0]?.textContent ?? 'parse error'}`);
  }
  return doc;
}

export function serializeNode(node: Node): string {
  return new XmldomXMLSerializer().serializeToString(
    node as unknown as Parameters<InstanceType<typeof XmldomXMLSerializer>['serializeToString']>[0],
  );
}

/** Serialize, re-prefixing the ORIGINAL XML declaration (serializers drop it). */
export function serializePart({ doc, text }: RawPart): string {
  const serialized = serializeNode(doc);
  if (serialized.startsWith('<?xml')) return serialized;
  const decl = /^\uFEFF?<\?xml[^>]*\?>\s*/.exec(text);
  return decl ? decl[0] + serialized : serialized;
}

/** A part, or null when the package has none at `path`. */
export async function findRawPart(
  pkg: OoxmlPackage,
  path: string,
  format: string,
): Promise<RawPart | null> {
  const bytes = await getPartBinary(pkg, path);
  if (!bytes) return null;
  const text = new TextDecoder().decode(bytes);
  return { text, doc: parsePart(text, format) };
}

export async function readRawPart(
  pkg: OoxmlPackage,
  path: string,
  format: string,
): Promise<RawPart> {
  const part = await findRawPart(pkg, path, format);
  if (!part) throw new Error(`Invalid ${format} package: part "${path}" is missing.`);
  return part;
}
