import pg from 'pg';

// OID 20 = int8 (BIGINT). Parse it as a JS BigInt: exact for every 64-bit value.
// Never parse money as Number: values above 2^53 - 1 silently lose precision.
const INT8_OID = 20;
pg.types.setTypeParser(INT8_OID, (value: string) => BigInt(value));