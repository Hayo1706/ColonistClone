const seatColors = ["#ed4738", "#3276ef", "#14824e", "#8a45be", "#b65110", "#007989", "#b03773", "#3c4656"];

export function seatColor(index: number) {
  return seatColors[index] ?? "#26282c";
}
