const labelTones: Record<string, string> = {
  blue: "#7DADF3",
  cyan: "#60B9CE",
  gray: "#96969F",
  green: "#66C59C",
  orange: "#F0AC77",
  pink: "#E69DCB",
  purple: "#BD9CEB",
  red: "#EB8F8C",
  yellow: "#DABF66",
};

export const labelColor = (color?: string | null) => {
  if (color?.startsWith("#") === true) {
    return color;
  }
  return labelTones[color ?? "gray"] ?? labelTones.gray;
};
