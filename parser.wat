(module
  (memory (export "memory") 1)
  (global $steps (mut i32) (i32.const 0))
  (export "reset" (func $reset))
  (func $reset (param $head i32) (param $prev i32) (param $ring i32)
    local.get $head
    i32.const 255
    i32.const 262144
    memory.fill
    local.get $prev
    i32.const 255
    i32.const 131072
    memory.fill
    local.get $ring
    i32.const 255
    i32.const 131072
    memory.fill
    i32.const 0
    global.set $steps)

  ;; how far two positions agree, at most cap; eight bytes a step
  (func $eq (param $src i32) (param $i i32) (param $p i32) (param $cap i32) (result i32)
    (local $len i32)
    (local $x i64)
    block $stop
      loop $wide
        local.get $len
        i32.const 8
        i32.add
        local.get $cap
        i32.gt_s
        br_if $stop
        local.get $src
        local.get $i
        i32.add
        local.get $len
        i32.add
        i64.load
        local.get $src
        local.get $p
        i32.add
        local.get $len
        i32.add
        i64.load
        i64.xor
        local.tee $x
        i64.eqz
        i32.eqz
        if
          local.get $x
          i64.ctz
          i32.wrap_i64
          i32.const 3
          i32.shr_u
          local.get $len
          i32.add
          local.set $len
          local.get $len
          return
        end
        local.get $len
        i32.const 8
        i32.add
        local.set $len
        br $wide
      end
    end
    block $byteDone
      loop $byte
        local.get $len
        local.get $cap
        i32.ge_s
        br_if $byteDone
        local.get $src
        local.get $p
        i32.add
        local.get $len
        i32.add
        i32.load8_u
        local.get $src
        local.get $i
        i32.add
        local.get $len
        i32.add
        i32.load8_u
        i32.ne
        br_if $byteDone
        local.get $len
        i32.const 1
        i32.add
        local.set $len
        br $byte
      end
    end
    local.get $len)

  (export "insert" (func $insert))
  (func $insert (param $src i32) (param $i i32) (param $n i32) (param $head i32) (param $prev i32) (param $ring i32)
    (local $h i32)
    local.get $i
    i32.const 4
    i32.add
    local.get $n
    i32.gt_s
    if
      return
    end
    local.get $src
    local.get $i
    i32.add
    i32.load8_u
    i32.const 506832829
    i32.mul
    local.get $src
    local.get $i
    i32.add
    i32.load8_u offset=1
    i32.const 11
    i32.shl
    i32.xor
    local.get $src
    local.get $i
    i32.add
    i32.load8_u offset=2
    i32.const 6
    i32.shl
    i32.xor
    local.get $src
    local.get $i
    i32.add
    i32.load8_u offset=3
    i32.xor
    i32.const 65535
    i32.and
    local.set $h
    local.get $prev
    local.get $i
    i32.const 32767
    i32.and
    i32.const 4
    i32.mul
    i32.add
    local.get $head
    local.get $h
    i32.const 4
    i32.mul
    i32.add
    i32.load
    i32.store
    local.get $ring
    local.get $i
    i32.const 32767
    i32.and
    i32.const 4
    i32.mul
    i32.add
    local.get $i
    i32.store
    local.get $head
    local.get $h
    i32.const 4
    i32.mul
    i32.add
    local.get $i
    i32.store)

  ;; the whole forward pass: for every position the Pareto frontier of (length, nearest distance), at most K points
  (export "build" (func $build))
  (func $build (param $src i32) (param $n i32) (param $depth i32) (param $head i32) (param $prev i32) (param $ring i32) (param $idx i32) (param $arena i32) (param $kmax i32) (param $bpp i32) (param $stride i32) (result i32)
    (local $i i32)
    (local $h i32)
    (local $p i32)
    (local $chain i32)
    (local $cap i32)
    (local $best i32)
    (local $len i32)
    (local $at i32)
    (local $start i32)
    (local $dist i32)
    block $done
      loop $outer
        local.get $i
        local.get $n
        i32.const 3
        i32.sub
        i32.gt_s
        br_if $done
        global.get $steps
        i32.const 1
        i32.add
        global.set $steps
        global.get $steps
        i32.const 40000000
        i32.gt_s
        br_if $done
        global.get $steps
        i32.const 1
        i32.add
        global.set $steps
        global.get $steps
        i32.const 40000000
        i32.gt_s
        br_if $done
        local.get $src
        local.get $i
        i32.add
        i32.load8_u
        i32.const 506832829
        i32.mul
        local.get $src
        local.get $i
        i32.add
        i32.load8_u offset=1
        i32.const 11
        i32.shl
        i32.xor
        local.get $src
        local.get $i
        i32.add
        i32.load8_u offset=2
        i32.const 6
        i32.shl
        i32.xor
        local.get $src
        local.get $i
        i32.add
        i32.load8_u offset=3
        i32.xor
        i32.const 65535
        i32.and
        local.set $h
        local.get $n
        local.get $i
        i32.sub
        local.set $cap
        local.get $cap
        i32.const 258
        i32.gt_s
        if
          i32.const 258
          local.set $cap
        end
        local.get $idx
        local.get $i
        i32.const 4
        i32.mul
        i32.add
        local.get $at
        i32.store
        local.get $at
        local.set $start
        i32.const 2
        local.set $best
        ;; explicit probe at a geometric distance
        i32.const 1
        local.set $dist
        local.get $dist
        i32.const 1
        i32.ge_s
        if
          local.get $i
          local.get $dist
          i32.ge_s
          if
            local.get $src
            local.get $i
            local.get $i
            local.get $dist
            i32.sub
            local.get $cap
            call $eq
            local.tee $len
            local.get $best
            i32.gt_s
            if
              local.get $arena
              local.get $at
              i32.const 4
              i32.mul
              i32.add
              local.get $dist
              i32.const 16
              i32.shl
              local.get $len
              i32.or
              i32.store
              local.get $at
              i32.const 1
              i32.add
              local.set $at
              local.get $len
              local.set $best
            end
            local.get $at
            local.get $start
            i32.sub
            local.get $kmax
            i32.ge_s
            if
              local.get $n
              i32.const 3
              i32.sub
              local.set $i
            end
          end
        end
        ;; explicit probe at a geometric distance
        local.get $bpp
        local.set $dist
        local.get $dist
        i32.const 1
        i32.ge_s
        if
          local.get $i
          local.get $dist
          i32.ge_s
          if
            local.get $src
            local.get $i
            local.get $i
            local.get $dist
            i32.sub
            local.get $cap
            call $eq
            local.tee $len
            local.get $best
            i32.gt_s
            if
              local.get $arena
              local.get $at
              i32.const 4
              i32.mul
              i32.add
              local.get $dist
              i32.const 16
              i32.shl
              local.get $len
              i32.or
              i32.store
              local.get $at
              i32.const 1
              i32.add
              local.set $at
              local.get $len
              local.set $best
            end
            local.get $at
            local.get $start
            i32.sub
            local.get $kmax
            i32.ge_s
            if
              local.get $n
              i32.const 3
              i32.sub
              local.set $i
            end
          end
        end
        ;; explicit probe at a geometric distance
        local.get $stride local.get $bpp i32.sub
        local.set $dist
        local.get $dist
        i32.const 1
        i32.ge_s
        if
          local.get $i
          local.get $dist
          i32.ge_s
          if
            local.get $src
            local.get $i
            local.get $i
            local.get $dist
            i32.sub
            local.get $cap
            call $eq
            local.tee $len
            local.get $best
            i32.gt_s
            if
              local.get $arena
              local.get $at
              i32.const 4
              i32.mul
              i32.add
              local.get $dist
              i32.const 16
              i32.shl
              local.get $len
              i32.or
              i32.store
              local.get $at
              i32.const 1
              i32.add
              local.set $at
              local.get $len
              local.set $best
            end
            local.get $at
            local.get $start
            i32.sub
            local.get $kmax
            i32.ge_s
            if
              local.get $n
              i32.const 3
              i32.sub
              local.set $i
            end
          end
        end
        ;; explicit probe at a geometric distance
        local.get $stride
        local.set $dist
        local.get $dist
        i32.const 1
        i32.ge_s
        if
          local.get $i
          local.get $dist
          i32.ge_s
          if
            local.get $src
            local.get $i
            local.get $i
            local.get $dist
            i32.sub
            local.get $cap
            call $eq
            local.tee $len
            local.get $best
            i32.gt_s
            if
              local.get $arena
              local.get $at
              i32.const 4
              i32.mul
              i32.add
              local.get $dist
              i32.const 16
              i32.shl
              local.get $len
              i32.or
              i32.store
              local.get $at
              i32.const 1
              i32.add
              local.set $at
              local.get $len
              local.set $best
            end
            local.get $at
            local.get $start
            i32.sub
            local.get $kmax
            i32.ge_s
            if
              local.get $n
              i32.const 3
              i32.sub
              local.set $i
            end
          end
        end
        ;; explicit probe at a geometric distance
        local.get $stride local.get $bpp i32.add
        local.set $dist
        local.get $dist
        i32.const 1
        i32.ge_s
        if
          local.get $i
          local.get $dist
          i32.ge_s
          if
            local.get $src
            local.get $i
            local.get $i
            local.get $dist
            i32.sub
            local.get $cap
            call $eq
            local.tee $len
            local.get $best
            i32.gt_s
            if
              local.get $arena
              local.get $at
              i32.const 4
              i32.mul
              i32.add
              local.get $dist
              i32.const 16
              i32.shl
              local.get $len
              i32.or
              i32.store
              local.get $at
              i32.const 1
              i32.add
              local.set $at
              local.get $len
              local.set $best
            end
            local.get $at
            local.get $start
            i32.sub
            local.get $kmax
            i32.ge_s
            if
              local.get $n
              i32.const 3
              i32.sub
              local.set $i
            end
          end
        end
        local.get $depth
        local.set $chain
        local.get $best
        local.get $cap
        i32.lt_s
        if
        local.get $head
        local.get $h
        i32.const 4
        i32.mul
        i32.add
        i32.load
        local.set $p
        block $chainDone
          loop $chainLoop
            local.get $p
            i32.const -1
            i32.eq
            br_if $chainDone
            local.get $chain
            i32.const 0
            i32.le_s
            br_if $chainDone
            local.get $i
            local.get $p
            i32.sub
            local.set $dist
            local.get $dist
            i32.const 32768
            i32.gt_s
            br_if $chainDone
            ;; the ring slot must still hold this position, or the link is stale
            local.get $ring
            local.get $p
            i32.const 32767
            i32.and
            i32.const 4
            i32.mul
            i32.add
            i32.load
            local.get $p
            i32.ne
            br_if $chainDone
            local.get $src
            local.get $i
            local.get $p
            local.get $cap
            call $eq
            local.tee $len
            local.get $best
            i32.gt_s
            if
              local.get $arena
              local.get $at
              i32.const 4
              i32.mul
              i32.add
              local.get $dist
              i32.const 16
              i32.shl
              local.get $len
              i32.or
              i32.store
              local.get $at
              i32.const 1
              i32.add
              local.set $at
              local.get $len
              local.set $best
              local.get $best
              local.get $cap
              i32.ge_s
              br_if $chainDone
              local.get $at
              local.get $start
              i32.sub
              local.get $kmax
              i32.ge_s
              br_if $chainDone
            end
            local.get $prev
            local.get $p
            i32.const 32767
            i32.and
            i32.const 4
            i32.mul
            i32.add
            i32.load
            local.set $p
            local.get $chain
            i32.const 1
            i32.sub
            local.set $chain
            br $chainLoop
          end
        end
        ;; insert this position
        end
        local.get $src
        local.get $i
        local.get $n
        local.get $head
        local.get $prev
        local.get $ring
        call $insert
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br $outer
      end
    end
    local.get $idx
    local.get $n
    i32.const 4
    i32.mul
    i32.add
    local.get $at
    i32.store
    local.get $at)

  ;; one chunk of the backward DP over the arena
  (export "dp" (func $dp))
  (func $dp (param $src i32) (param $from i32) (param $to i32) (param $idx i32) (param $arena i32) (param $litCost i32) (param $lenCost i32) (param $distCost i32) (param $cost i32) (param $step i32) (param $arg i32)
    (local $i i32)
    (local $best f64)
    (local $how i32)
    (local $argAt i32)
    (local $c f64)
    (local $limit i32)
    (local $k i32)
    (local $end i32)
    (local $v i32)
    (local $len i32)
    (local $dist i32)
    (local $prevLen i32)
    (local $L i32)
    local.get $cost
    local.get $to
    i32.const 8
    i32.mul
    i32.add
    f64.const 0
    f64.store
    local.get $to
    i32.const 1
    i32.sub
    local.set $i
    block $done
      loop $outer
        local.get $i
        local.get $from
        i32.lt_s
        br_if $done
        ;; a literal is always affordable
        local.get $cost
        local.get $i
        i32.const 1
        i32.add
        i32.const 8
        i32.mul
        i32.add
        f64.load
        local.get $litCost
        local.get $src
        local.get $i
        i32.add
        i32.load8_u
        i32.const 4
        i32.mul
        i32.add
        f32.load
        f64.promote_f32
        f64.add
        local.set $best
        i32.const 1
        local.set $how
        i32.const 0
        local.set $argAt
        local.get $to
        local.get $i
        i32.sub
        local.set $limit
        local.get $limit
        i32.const 258
        i32.gt_s
        if
          i32.const 258
          local.set $limit
        end
        local.get $idx
        local.get $i
        i32.const 4
        i32.mul
        i32.add
        i32.load
        local.set $k
        local.get $idx
        local.get $i
        i32.const 4
        i32.mul
        i32.add
        i32.load offset=4
        local.set $end
        i32.const 2
        local.set $prevLen
        block $arenaDone
          loop $arenaLoop
            local.get $k
            local.get $end
            i32.ge_s
            br_if $arenaDone
            local.get $arena
            local.get $k
            i32.const 4
            i32.mul
            i32.add
            i32.load
            local.tee $v
            i32.const 65535
            i32.and
            local.set $len
            local.get $v
            i32.const 16
            i32.shr_u
            local.set $dist
            local.get $prevLen
            local.get $limit
            i32.ge_s
            br_if $arenaDone
            local.get $len
            local.get $limit
            i32.gt_s
            if
              local.get $limit
              local.set $len
            end
            local.get $len
            local.get $prevLen
            i32.le_s
            if
              local.get $k
              i32.const 1
              i32.add
              local.set $k
              br $arenaLoop
            end
            ;; every length up to 40, then only the top of a longer band
            local.get $prevLen
            i32.const 1
            i32.add
            local.set $L
            block $bandDone
              loop $band
                local.get $L
                local.get $len
                i32.gt_s
                br_if $bandDone
                local.get $L
                i32.const 1000
                i32.gt_s
                local.get $L
                local.get $len
                i32.const 2
                i32.sub
                i32.lt_s
                i32.and
                if
                  local.get $len
                  i32.const 2
                  i32.sub
                  local.set $L
                end
                local.get $cost
                local.get $i
                local.get $L
                i32.add
                i32.const 8
                i32.mul
                i32.add
                f64.load
                local.get $lenCost
                local.get $L
                i32.const 4
                i32.mul
                i32.add
                f32.load
                f64.promote_f32
                f64.add
                local.get $distCost
                local.get $dist
                i32.const 4
                i32.mul
                i32.add
                f32.load
                f64.promote_f32
                f64.add
                local.tee $c
                local.get $best
                f64.lt
                if
                  local.get $c
                  local.set $best
                  local.get $L
                  local.set $how
                  local.get $dist
                  local.set $argAt
                end
                local.get $L
                i32.const 1
                i32.add
                local.set $L
                br $band
              end
            end
            local.get $len
            local.set $prevLen
            local.get $k
            i32.const 1
            i32.add
            local.set $k
            br $arenaLoop
          end
        end
        local.get $cost
        local.get $i
        i32.const 8
        i32.mul
        i32.add
        local.get $best
        f64.store
        local.get $step
        local.get $i
        i32.const 2
        i32.mul
        i32.add
        local.get $how
        i32.store16
        local.get $arg
        local.get $i
        i32.const 2
        i32.mul
        i32.add
        local.get $argAt
        i32.store16
        local.get $i
        i32.const 1
        i32.sub
        local.set $i
        br $outer
      end
    end)
)
