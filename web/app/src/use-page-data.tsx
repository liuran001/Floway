import { useEffect, useRef, useState, type ComponentType, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { useNavigate } from 'react-router';

import { newerPageData } from './page-data';

interface Adopted<T> {
  shown: T;
  newer: T;
  count: number;
}

const usePageAdoption = <T extends object>(loaderData: T): { data: T; count: number } => {
  const navigate = useNavigate();
  const [adopted, setAdopted] = useState<Adopted<T>>();
  useEffect(() => {
    let current = true;
    newerPageData(loaderData)?.then(newer => {
      if (current && newer !== undefined) setAdopted(previous => ({ shown: loaderData, newer, count: (previous?.count ?? 0) + 1 }));
    }, (failure: unknown) => {
      if (!current) return;
      // What the loader would have done with it, had the page waited.
      const target = failure instanceof Response ? failure.headers.get('Location') : null;
      if (target !== null) void navigate(target, { replace: true });
      else setAdopted(() => { throw failure; });
    });
    return () => {
      current = false;
    };
  }, [loaderData, navigate]);
  return { data: adopted?.shown === loaderData ? adopted.newer : loaderData, count: adopted?.count ?? 0 };
};

/**
 * A page's loader data, replaced by the newer data loading behind it. State
 * seeded from it goes through `useSeededState`, or the page through
 * `restartOnNewerData`.
 */
export const usePageData = <T extends object>(loaderData: T): T => usePageAdoption(loaderData).data;

/** State that starts over whenever what it was seeded from is replaced. */
export const useSeededState = <T,>(seed: T): [T, Dispatch<SetStateAction<T>>] => {
  const [state, setState] = useState<T>(() => seed);
  const [source, setSource] = useState<T>(() => seed);
  if (source !== seed) {
    setSource(() => seed);
    setState(() => seed);
    return [seed, setState];
  }
  return [state, setState];
};

/**
 * For a page that polls: the newer data loading behind it, which the page's
 * first run takes for its answer if nobody has asked for anything else by then.
 */
export const useNewerPageData = <T extends object>(loaderData: T): RefObject<Promise<T | undefined> | undefined> =>
  useRef(newerPageData(loaderData));

/** Runs that first poll as soon as the page is up, rather than an interval later. */
export const useFirstPoll = (newerRef: RefObject<Promise<object | undefined> | undefined>, poll: (options: { background: boolean }) => Promise<void>): void => {
  const first = useRef(poll);
  useEffect(() => {
    if (newerRef.current !== undefined) void first.current({ background: true });
  }, [newerRef]);
};

/** For a page of forms: newer data that differs starts it over, as if it had just been opened. */
export const restartOnNewerData = <Props extends { loaderData: object }>(Page: ComponentType<Props>) =>
  function RestartingPage(props: Props) {
    const { data, count } = usePageAdoption(props.loaderData);
    return <Page {...props} key={count} loaderData={data} />;
  };
