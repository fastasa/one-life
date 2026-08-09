export const deriveBirthAtFromStartingAge = (worldTime: string, startingAgeYears: number) => {
  const birthAt = new Date(worldTime);
  const month = birthAt.getUTCMonth();
  const day = birthAt.getUTCDate();
  const birthYear = birthAt.getUTCFullYear() - startingAgeYears;
  const lastDayOfBirthMonth = new Date(Date.UTC(birthYear, month + 1, 0)).getUTCDate();
  birthAt.setUTCFullYear(birthYear, month, Math.min(day, lastDayOfBirthMonth));
  return birthAt.toISOString();
};

export const deriveStartingAgeYears = (birthAt: string, worldTime: string) => {
  const birth = new Date(birthAt);
  const current = new Date(worldTime);
  let years = current.getUTCFullYear() - birth.getUTCFullYear();
  const beforeBirthday = current.getUTCMonth() < birth.getUTCMonth()
    || (current.getUTCMonth() === birth.getUTCMonth() && current.getUTCDate() < birth.getUTCDate());
  if (beforeBirthday) years -= 1;
  return Math.max(0, years);
};
