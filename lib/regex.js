export default {
  section: /^\s*\[([^\]]*)\]\s*$/,
  // for a trimmed line: a lazy value before a trailing \s* is quadratic
  param: /^([\w@:._+\-/[\]]+)\s*(?:=\s*(.*))?$/,
  comment: /^\s*[;#].*$/,
  blank: /^\s*$/,
  continuation: /\\[ \t]*$/,
  is_integer: /^-?\d+$/,
  is_float: /^-?\d+\.\d+$/,
  is_truth: /^(?:true|yes|ok|enabled|on|1)$/i,
  is_array: /^(.+)\[\]$/,
}
