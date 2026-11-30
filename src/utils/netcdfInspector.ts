export interface NetCdfVariableSummary {
  name: string;
  dimensions: string[];
  type: string;
}

export interface NetCdfInspectionResult {
  filename: string;
  sizeBytes: number;
  format: 'NetCDF-3 Classic' | 'NetCDF-3 64-bit Offset' | 'NetCDF-4 / HDF5' | 'Unknown';
  validSignature: boolean;
  dimensions: Array<{ name: string; size: number }>;
  variables: NetCdfVariableSummary[];
  notes: string;
}

const NC_TYPES: Record<number, string> = {
  1: 'byte',
  2: 'char',
  3: 'short',
  4: 'int',
  5: 'float',
  6: 'double',
};

class BinaryReader {
  private view: DataView;
  private offset = 0;

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
  }

  hasBytes(n: number): boolean {
    return this.offset + n <= this.view.byteLength;
  }

  readUint32(): number {
    const val = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return val;
  }

  skip(n: number): void {
    this.offset += n;
  }

  readPaddedString(): string {
    const len = this.readUint32();
    const padded = len + ((4 - (len % 4)) % 4);
    if (!this.hasBytes(padded)) throw new Error('Header truncated');
    const bytes = new Uint8Array(this.view.buffer, this.offset, len);
    this.offset += padded;
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function skipAttributes(reader: BinaryReader): void {
  const tag = reader.readUint32();
  if (tag === 0) {
    reader.readUint32();
    return;
  }
  if (tag !== 12) return; // NC_ATTRIBUTE
  const count = reader.readUint32();
  for (let i = 0; i < count; i++) {
    reader.readPaddedString(); // attr name
    const ncType = reader.readUint32();
    const nelems = reader.readUint32();
    const elemSize = ncType === 1 || ncType === 2 ? 1 : ncType === 3 ? 2 : ncType === 6 ? 8 : 4;
    const rawBytes = nelems * elemSize;
    const padded = rawBytes + ((4 - (rawBytes % 4)) % 4);
    reader.skip(padded);
  }
}

export async function inspectNetCdfFile(file: File): Promise<NetCdfInspectionResult> {
  const headerSlice = await file.slice(0, Math.min(file.size, 131072)).arrayBuffer();
  const bytes = new Uint8Array(headerSlice);

  // Check NetCDF-4 / HDF5 magic bytes: 89 48 44 46 0d 0a 1a 0a
  const isHdf5 =
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x48 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a;

  if (isHdf5) {
    return {
      filename: file.name,
      sizeBytes: file.size,
      format: 'NetCDF-4 / HDF5',
      validSignature: true,
      dimensions: [],
      variables: [],
      notes: 'Valid HDF5 / NetCDF-4 signature verified. Full variable tree is parsed by xarray/netCDF4 on ingestion.',
    };
  }

  // Check NetCDF-3 magic: 'C', 'D', 'F', 0x01 or 0x02
  const isNc3 =
    bytes.length >= 8 &&
    bytes[0] === 0x43 &&
    bytes[1] === 0x44 &&
    bytes[2] === 0x46 &&
    (bytes[3] === 0x01 || bytes[3] === 0x02);

  if (!isNc3) {
    return {
      filename: file.name,
      sizeBytes: file.size,
      format: 'Unknown',
      validSignature: false,
      dimensions: [],
      variables: [],
      notes: 'File does not begin with NetCDF-3 (CDF) or NetCDF-4 (HDF5) magic bytes.',
    };
  }

  const version = bytes[3];
  const format = version === 1 ? 'NetCDF-3 Classic' : 'NetCDF-3 64-bit Offset';
  const dimensions: Array<{ name: string; size: number }> = [];
  const variables: NetCdfVariableSummary[] = [];

  try {
    const reader = new BinaryReader(headerSlice);
    reader.skip(4); // magic
    reader.readUint32(); // numrecs

    // Dimension list
    const dimTag = reader.readUint32();
    if (dimTag === 10) {
      const nDims = reader.readUint32();
      for (let i = 0; i < nDims; i++) {
        const name = reader.readPaddedString();
        const size = reader.readUint32();
        dimensions.push({ name, size });
      }
    } else if (dimTag === 0) {
      reader.readUint32();
    }

    // Global attributes
    skipAttributes(reader);

    // Variable list
    const varTag = reader.readUint32();
    if (varTag === 11) {
      const nVars = reader.readUint32();
      for (let i = 0; i < nVars; i++) {
        const name = reader.readPaddedString();
        const nVarDims = reader.readUint32();
        const dimNames: string[] = [];
        for (let d = 0; d < nVarDims; d++) {
          const dimId = reader.readUint32();
          dimNames.push(dimensions[dimId]?.name ?? `dim_${dimId}`);
        }
        skipAttributes(reader);
        const ncType = reader.readUint32();
        reader.readUint32(); // vsize
        reader.skip(version === 2 ? 8 : 4); // begin offset
        variables.push({
          name,
          dimensions: dimNames,
          type: NC_TYPES[ncType] ?? `type_${ncType}`,
        });
      }
    }
  } catch {
    return {
      filename: file.name,
      sizeBytes: file.size,
      format,
      validSignature: true,
      dimensions,
      variables,
      notes: 'Valid NetCDF-3 signature verified (header exceeded 128 KB inspection window).',
    };
  }

  return {
    filename: file.name,
    sizeBytes: file.size,
    format,
    validSignature: true,
    dimensions,
    variables,
    notes: `Parsed ${dimensions.length} dimensions and ${variables.length} variables from NetCDF-3 binary header.`,
  };
}
