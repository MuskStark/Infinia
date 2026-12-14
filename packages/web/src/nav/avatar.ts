/**
 * Shared rail avatar constants (specs/web R122 ③, card R7.1; R126 ②, card
 * R9.2): the user-avatar dot renders in the icon rail on every host — in
 * the rail top row (`data-part="rail-top"`, nav/RailTop.tsx) or, on a
 * macOS desktop with a leading traffic-light reserve, as the rail bottom
 * group's first item (`data-part="rail-avatar"`). One source for the dot so
 * both surfaces stay the same 24px circle.
 */

/** Width of the icon nav rail (NavRail `RAIL_LAYOUT`'s `w-[50px]`, Cherry's icon sidebar width). */
export const RAIL_WIDTH_PX = 50

/** The user-avatar dot shared by the rail top row's avatar and the rail's footer avatar. */
export const AVATAR_DOT_CLASS = 'h-6 w-6 rounded-full bg-[color:var(--accent)]'
