export const presets = {
  "centres": {
    "east-sands": {
      "subtitle": "East Sands Leisure Centre",
      "venueName": "East Sands Leisure Centre",
      "address": "St Mary Street, St Andrews, KY16 8LH",
      "phone": "01334 659473",
      "venueAddress": "St Mary Street, St Andrews, KY16 8LH · 01334 659473"
    },
    "cupar": {
      "subtitle": "Cupar Sports Centre",
      "venueName": "Cupar Sports Centre",
      "address": "Carslogie Road, Cupar, KY15 4HY",
      "phone": "01334 659324",
      "venueAddress": "Carslogie Road, Cupar, KY15 4HY · 01334 659324"
    },
    "leven": {
      "subtitle": "Leven Leisure Centre",
      "venueName": "Leven Leisure Centre",
      "address": "Promenade, Leven, KY8 4PA",
      "phone": "01334 659325",
      "venueAddress": "Promenade, Leven, KY8 4PA · 01334 659325"
    },
    "kirkcaldy": {
      "subtitle": "Kirkcaldy Leisure Centre",
      "venueName": "Kirkcaldy Leisure Centre",
      "address": "Esplanade, Kirkcaldy, KY1 1HR",
      "phone": "01592 583306",
      "venueAddress": "Esplanade, Kirkcaldy, KY1 1HR · 01592 583306"
    },
    "michael-woods": {
      "subtitle": "Michael Woods Sports and Leisure Centre",
      "venueName": "Michael Woods Sports and Leisure Centre",
      "address": "Viewfield, Glenrothes, KY6 2RD",
      "phone": "01592 583305",
      "venueAddress": "Viewfield, Glenrothes, KY6 2RD · 01592 583305"
    },
    "beacon": {
      "subtitle": "Beacon Leisure Centre",
      "venueName": "Beacon Leisure Centre",
      "address": "Lammerlaws Road, Burntisland, KY3 9BS",
      "phone": "01592 583383",
      "venueAddress": "Lammerlaws Road, Burntisland, KY3 9BS · 01592 583383"
    },
    "bowhill": {
      "subtitle": "Bowhill Swimming Pool",
      "venueName": "Bowhill Swimming Pool",
      "address": "Station Road, Cardenden, Lochgelly, KY5 0BW",
      "phone": "01592 583304",
      "venueAddress": "Station Road, Cardenden, Lochgelly, KY5 0BW · 01592 583304"
    },
    "carnegie": {
      "subtitle": "Carnegie Leisure Centre",
      "venueName": "Carnegie Leisure Centre",
      "address": "46 Pilmuir Street, Dunfermline, KY12 0QE",
      "phone": "01383 602304",
      "venueAddress": "46 Pilmuir Street, Dunfermline, KY12 0QE · 01383 602304"
    },
    "cowdenbeath": {
      "subtitle": "Cowdenbeath Leisure Centre",
      "venueName": "Cowdenbeath Leisure Centre",
      "address": "Pit Road, Cowdenbeath, KY4 9NN",
      "phone": "01383 602305",
      "venueAddress": "Pit Road, Cowdenbeath, KY4 9NN · 01383 602305"
    }
  },
  "types": [
    {
      "id": "public-swimming",
      "name": "Public Swimming",
      "defaultTitle": "Public Swimming",
      "colour": "#b6defb"
    },
    {
      "id": "lane-swimming",
      "name": "Lane Swimming",
      "defaultTitle": "Lane Swimming",
      "colour": "#7cbbdf"
    },
    {
      "id": "lessons",
      "name": "Lessons",
      "defaultTitle": "Swimming Lessons",
      "colour": "#0071db"
    },
    {
      "id": "club-booking",
      "name": "Club Booking",
      "defaultTitle": "Club Booking",
      "colour": "#f4e32a"
    },
    {
      "id": "aqua-class",
      "name": "Aqua Class",
      "defaultTitle": "Aqua Class",
      "colour": "#91c9a8"
    },
    {
      "id": "closure",
      "name": "Pool Closure",
      "defaultTitle": "CLOSED",
      "colour": "#c9ced2"
    },
    {
      "id": "pool-party",
      "name": "Pool Party",
      "defaultTitle": "Pool Party",
      "colour": "#ff24f8"
    }
  ],
  "policy": "Children under 8 years must be accompanied by an adult aged 16 or over in the same water. Parent/child ratios: 1 adult to 2 children under 5 years, or 1 adult to 3 children aged 5–7 years."
}

const weekdays = (weekday, weekend) => [...Array(5).fill(weekday), weekend, weekend]
const hours = {
  'east-sands': [['08:00','22:00'], ['07:00','21:00'], ['08:00','21:00'], ['07:00','22:00'], ['08:30','20:30'], ['08:00','14:30'], ['08:00','14:30']],
  cupar: [['07:00','21:00'], ['07:00','22:00','11:00','14:30'], ['07:00','22:00'], ['07:00','22:00','11:00','14:30'], ['07:00','20:00'], ['08:00','15:00'], ['08:00','15:00']],
  leven: [...Array(5).fill(['07:00','21:00']), ['08:00','17:00'], ['08:00','16:00']],
  kirkcaldy: weekdays(['06:00','22:00'], ['08:00','18:00']),
  'michael-woods': weekdays(['06:00','22:00'], ['08:00','17:00']),
  beacon: [...Array(5).fill(['11:00','21:00']), ['08:00','15:00'], ['09:00','16:00']],
  bowhill: [['14:00','21:30'], ['14:00','20:30'], ['14:00','20:30'], ['14:00','21:00'], ['10:00','20:00'], ['08:00','13:00'], ['08:00','13:00']],
  carnegie: weekdays(['06:00','22:00'], ['08:00','17:00']),
  cowdenbeath: weekdays(['06:00','22:00'], ['08:00','15:00']),
}
hours.leven[1] = ['07:00','22:00']
for (const [id, centre] of Object.entries(presets.centres)) {
  centre.hours = hours[id]
  centre.hoursSource = `https://www.fifeleisure.org.uk/locations/${id}/`
}
presets.centres.cupar.subtitle = presets.centres.cupar.venueName = 'Cupar Leisure Centre'
