/** Copy that the narrow layout shortens; the wide text shows from tablet width up. */
export const ResponsiveCopy = ({
  narrow,
  wide,
}: {
  narrow: string;
  wide: string;
}) => (
  <>
    <span className="home-wide">{wide}</span>
    <span className="home-narrow">{narrow}</span>
  </>
);
