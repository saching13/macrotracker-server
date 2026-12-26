import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

/*
 * Reading a barcode for a form: the barcode screen hands over the number
 * instead of looking it up. A route's params can't hold a function, so it
 * waits here. One is read at a time.
 */

type OnRead = (digits: string) => void;
let waiting: OnRead | null = null;

/** Opens the barcode screen. `onRead` gets the number, and isn't called when it's canceled. */
export function useReadBarcode(): (onRead: OnRead) => void {
  const router = useRouter();
  return useCallback(
    (onRead) => {
      waiting = onRead;
      // Not `push`: a double tap would open two.
      router.navigate('/barcode');
    },
    [router],
  );
}

/** For the barcode screen: who it reads for; null to look the food up and log it. */
export function useBarcodeReader(): OnRead | null {
  const [reader] = useState(() => waiting);
  useEffect(
    () => () => {
      if (reader) waiting = null;
    },
    [reader],
  );
  return reader;
}
