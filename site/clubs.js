const clubGroups = {
  "Học thuật": {
    "libertus": "Libertus",
    "yhsc": "YenHoa Steam Club",
    "yec": "YenHoa English Club",
    "yds": "YenHoa Debate Society"
  },
  "Nghệ thuật": {
    "lac": "Life Art Club",
    "glee": "Glee Yên Hòa",
    "gim": "Grace in Motion",
    "sr": "Spectre Realm",
    "poy": "Photo of Youth"
  },
  "Thể thao": {
    "ycc": "YenHoa Chess Club",
    "yfc": "YenHoa Football Club",
    "yhbt": "YenHoa Basketball Team",
    "yat": "YenHoa Ace Team"
  },
  "Truyền thông": {
    "hoe": "Healers Of The Earth",
    "hoy": "Humans of Yenhoa",
    "yhd": "YenHoa Dream",
    "ppagazine": "Ppagazine",
    "vis": "Vitamin Smile"
  },
  "Thủ công": {
    "ymc": "Yenhoa Miraculous Club",
    "ylp": "YenHoa La Pâtisserie",
    "yoc": "Yenhoa Origami Club"
  }
}
const clubNames = Object.assign({}, ...Object.values(clubGroups))
const clubOptions = () => Object.entries(clubGroups).map(([group, members]) =>
  '<optgroup label="' + esc(group) + '">' + Object.entries(members).map(([id, name]) =>
    '<option value="' + id + '">' + esc(name) + '</option>').join('') + '</optgroup>').join('')
