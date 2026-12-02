BASE=https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.16
mkdir -p vendor/codemirror/addon/edit vendor/codemirror/addon/comment \
         vendor/codemirror/addon/hint vendor/codemirror/mode/clike vendor/codemirror/theme
curl -fL -o vendor/codemirror/codemirror.css              $BASE/codemirror.min.css
curl -fL -o vendor/codemirror/codemirror.js               $BASE/codemirror.min.js
curl -fL -o vendor/codemirror/mode/clike/clike.js         $BASE/mode/clike/clike.min.js
curl -fL -o vendor/codemirror/addon/edit/matchbrackets.js $BASE/addon/edit/matchbrackets.min.js
curl -fL -o vendor/codemirror/addon/edit/closebrackets.js $BASE/addon/edit/closebrackets.min.js
curl -fL -o vendor/codemirror/addon/comment/comment.js    $BASE/addon/comment/comment.min.js
curl -fL -o vendor/codemirror/addon/hint/show-hint.css    $BASE/addon/hint/show-hint.min.css
curl -fL -o vendor/codemirror/addon/hint/show-hint.js     $BASE/addon/hint/show-hint.min.js
curl -fL -o vendor/codemirror/addon/hint/anyword-hint.js  $BASE/addon/hint/anyword-hint.min.js
curl -fL -o vendor/codemirror/theme/material-darker.css   $BASE/theme/material-darker.min.css
