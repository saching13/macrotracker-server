import { history } from '@macrotracker/shared';
import { FileError, unzipText } from '../files/pick';

/* Another app's export, from the file someone picked. Its name and contents never reach an error or a log. */

export const MAX_FILE_BYTES = 30_000_000;
const MAX_TEXT_BYTES = 100_000_000;

/** After what's wrong with a file. */
export const WHICH_FILE =
  'Choose MacroFactor’s Granular export (.xlsx), or the .zip or a .csv from MyFitnessPal’s export.';

const NOT_XLSX = 'That file isn’t a valid .xlsx.';

const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5);
/** A spreadsheet's XML, or the CSVs in a zip; not pictures or anything else in there. */
const isText = (path: string) => /^xl\/.*\.(xml|rels)$|\.csv$/i.test(path);

/** Goes by what's in the file: a browser or Files may have renamed it. Throws a FileError. */
export function readExport({ name, bytes }: { name: string; bytes: Uint8Array }): history.History {
  try {
    if (isZip(bytes)) {
      const files = unzipText(bytes, { maxBytes: MAX_TEXT_BYTES, only: isText });
      const spreadsheet = /\.xlsx$/i.test(name) && files.size === 0;
      return spreadsheet || [...files.keys()].some((path) => path.startsWith('xl/'))
        ? history.readSpreadsheet(files)
        : history.readCsvs(files);
    }
    // Not `fatal`: a name that isn't UTF-8 mustn't stop the rest.
    const text = new TextDecoder().decode(bytes);
    if (/\.xlsx$/i.test(name) && text.includes('\0')) throw new history.HistoryError(NOT_XLSX);
    return history.readCsvs(new Map([['export.csv', text]]));
  } catch (e) {
    if (e instanceof FileError) throw e;
    const problem = e instanceof history.HistoryError ? e.message : 'The file couldn’t be read.';
    throw new FileError(`${problem} ${WHICH_FILE}`);
  }
}
