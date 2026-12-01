/** Copy JSON-compatible data without silent conversion or shared references. Cycles are rejected. */
export function copyData(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'object' || value === null) throw new TypeError('Expected finite JSON data');
  if (ancestors.has(value)) throw new TypeError('Cyclic data is not supported');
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
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor.enumerable || !('value' in descriptor)) throw new TypeError('Expected enumerable data properties');
      Object.defineProperty(result, key, { value: copyData(descriptor.value, ancestors), enumerable: true, writable: true, configurable: true });
    }
    return result;
  } finally { ancestors.delete(value); }
}

/** Recursively freeze an already validated data copy. @returns {*} The same value, frozen. */
export function freezeData(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeData(child);
    Object.freeze(value);
  }
  return value;
}

/** Validate a nonempty string key shared by definition and persistence stores. */
export function assertKey(key) {
  if (typeof key !== 'string' || !key) throw new TypeError('Key must be a nonempty string');
}
