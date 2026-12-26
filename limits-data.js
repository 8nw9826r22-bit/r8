// Measured by driving the physics of this simulator, without graphics, on level old tarmac as rough as this road, at 4 °C with tyres that started at
// 20 °C. circle: bend radius in metres, sideways g at which the front or rear tyres begin to slide while speed rises slowly (average of stability
// control on and off). Numbers in {} are mph and are shown in the chosen unit.
export const LIMITS = { oldGrip: .88, circle: [[15, .845], [30, .90], [50, .875], [75, .786], [113, .883], [170, .897], [250, .861], [400, .857], [800, .85]], rows: [
  ['113 m bend with the tyres in the grit at the edge', '{57}'], ['113 m bend on the verge', '{44}'],
  ['Floor it in a bend, stability control on', 'No spin'], ['Floor it in a bend, control off, hands still', 'Spins, even at half the speed above'],
  ['Lift off or brake hard in a bend, up to 95% of the limit', 'No spin'],
  ['Sudden swerve, control on', 'No spin up to {110}'], ['Quick swerve, control off (90° each way)', 'Spins from {70}'], ['Violent swerve, control off (150°)', 'Spins from {50}'],
  ['Floor it in a straight line, control off', 'Wheels spin up to about {50}'],
  ['Stop from 60 mph, clean tarmac', '44 m'], ['Stop from 60 mph, gritty tarmac', '62 m'], ['Stop from 60 mph, on the verge', '81 m'], ['Same car on a warm test track', '34 m']] };
