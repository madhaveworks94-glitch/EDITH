import { loadFont as inter } from '@remotion/google-fonts/Inter';
import { loadFont as poppins } from '@remotion/google-fonts/Poppins';
import { loadFont as montserrat } from '@remotion/google-fonts/Montserrat';
import { loadFont as bebas } from '@remotion/google-fonts/BebasNeue';
import { loadFont as playfair } from '@remotion/google-fonts/PlayfairDisplay';

const load = (fn: any, weights: string[]) => {
  try {
    return fn('normal', { weights, subsets: ['latin'] }).fontFamily as string;
  } catch {
    return fn().fontFamily as string;
  }
};

export const FONT_STACK: Record<string, string> = {
  Inter: `${load(inter, ['400', '700', '900'])}, sans-serif`,
  Poppins: `${load(poppins, ['400', '700', '900'])}, sans-serif`,
  Montserrat: `${load(montserrat, ['400', '700', '900'])}, sans-serif`,
  'Bebas Neue': `${load(bebas, ['400'])}, sans-serif`,
  'Playfair Display': `${load(playfair, ['400', '700', '900'])}, serif`,
};
