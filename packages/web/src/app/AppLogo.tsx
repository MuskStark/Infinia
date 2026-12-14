/**
 * The Infinia mark, one source for every in-app appearance: the boot, failure
 * and setup screens, the about page, assistant message avatars and the
 * browser tab icon (`public/infinia-logo.svg`, also the favicon). Decorative
 * wherever the product name is printed next to it, so the image is always
 * `aria-hidden` and the caller keeps `data-part` for its own tests.
 */
export interface AppLogoProps {
  'data-part'?: string
  className?: string
}

export function AppLogo({ 'data-part': dataPart, className }: AppLogoProps): React.ReactNode {
  return <img src="/infinia-logo.svg" alt="" aria-hidden="true" draggable={false} data-part={dataPart} className={className} />
}
