/**
 * JSON-data boundary shared by definitions, storage and gameplay snapshots. Copy before freezing or persisting. Only plain finite JSON data is supported; broadening types changes every save contract. This is not a serializer for class instances.
 * @module core/data
 */
/**
 * Copy without silent conversion, accessors running, or shared mutable references.
 * @param {*} value Finite JSON data. @param {Set<object>} ancestors Internal recursion path; omit in callers.
 * @returns {*} Detached data with the same own values.
 * @throws {TypeError} Cycles, non-JSON values, sparse arrays, symbols or accessor properties.
 */
export function copyData(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'object' || value === null) throw new TypeError('Expected finite JSON data');
  if (ancestors.has(value)) throw new TypeError('Cyclic data is not supported');
  // Inspect descriptors below, never invoke getters. Shared children are allowed; cycles are not.
  const array = Array.isArray(value);
  if (!array && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new TypeError('Expected plain data object');
  }
  const keys = Reflect.ownKeys(value).filter(key => !(array && key === 'length'));
  if (keys.some(key => typeof key !== 'string')) throw new TypeError('Symbol keys are not JSON data');
  if (array && (keys.length !== value.length || keys.some((key, i) => key !== String(i)))) {
    throw new TypeError('Expected dense array without extra properties');
  }
  ancestors.add(value);
  try {
    const result = array ? [] : {};
    // Define own properties so special names remain ordinary data, not setters.
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor.enumerable || !('value' in descriptor)) throw new TypeError('Expected enumerable data properties');
      Object.defineProperty(result, key, { value: copyData(descriptor.value, ancestors), enumerable: true, writable: true, configurable: true });
    }
    return result;
  // Always leave this recursion branch, including when a child fails validation.
  } finally { ancestors.delete(value); }
}

/**
 * Freeze an already validated copy, normally produced by copyData.
 * @param {*} value Acyclic JSON data. @returns {*} Same reference, deeply frozen.
 * @throws {TypeError} Runtime freeze errors; cycles are outside this helper's contract.
 */
export function freezeData(value) {
  // Freeze children first; a shallow freeze alone would leave nested state writable.
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeData(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * Validate an identifier without trimming or coercing it.
 * @param {string} key Exact identifier; special names are valid.
 * @returns {void} No result. @throws {TypeError} Empty or nonstring key.
 */
export function assertKey(key) {
  // Silent normalization would hide mistakes and merge otherwise distinct identifiers.
  if (typeof key !== 'string' || !key) throw new TypeError('Key must be a nonempty string');
}
