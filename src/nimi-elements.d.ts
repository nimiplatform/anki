import type { DetailedHTMLProps, HTMLAttributes } from 'react';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'nimi-shell': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        'app-id'?: string;
      };
      'nimi-model-pill': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        'slot-id'?: string;
      };
    }
  }
}

export {};
