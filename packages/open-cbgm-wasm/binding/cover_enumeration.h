#ifndef COVER_ENUMERATION_H
#define COVER_ENUMERATION_H

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <optional>
#include <set>
#include <vector>

#include "set_cover_solver.h"

// Enumerates the covers upstream's set_cover_solver::branch_and_bound lists, pruning with dual lower bounds.
class cover_enumeration {
	using cost_t = int64_t;
	using cover = std::vector<unsigned int>;
	using bitset = std::vector<uint64_t>;

	const std::vector<set_cover_row> & rows;
	const bool minimum_only;
	std::vector<cost_t> costs;
	std::vector<cover> support;
	std::vector<bitset> coverage;
	cost_t limit = 0;
	std::vector<bool> excluded;
	cover selected;
	std::vector<cover> covers;

	static bool contains(const bitset & bits, size_t i) {
		return bits[i / 64] >> (i % 64) & 1;
	}

	static bool is_subset(const bitset & a, const bitset & b) {
		for (size_t word = 0; word < a.size(); word++) {
			if (a[word] & ~b[word]) {
				return false;
			}
		}
		return true;
	}

	static bitset to_bitset(const cover & members, size_t size) {
		bitset bits((size + 63) / 64);
		for (unsigned int i : members) {
			bits[i / 64] |= uint64_t(1) << (i % 64);
		}
		return bits;
	}

	// Scaled integer costs match upstream's float sums only when every partial sum is exact in a float.
	std::optional<int> scale_costs() {
		for (int shift = 0; shift <= std::numeric_limits<float>::digits; shift++) {
			double total = 0;
			bool integral = true;
			for (const set_cover_row & row : rows) {
				const double value = std::ldexp(double(row.cost), shift);
				if (!(value > 0)) {
					return std::nullopt;
				}
				total += value;
				integral &= std::floor(value) == value;
			}
			if (total > std::ldexp(1.0, std::numeric_limits<float>::digits)) {
				return std::nullopt;
			}
			if (integral) {
				for (const set_cover_row & row : rows) {
					costs.push_back(cost_t(std::ldexp(double(row.cost), shift)));
				}
				limit = cost_t(total);
				return shift;
			}
		}
		return std::nullopt;
	}

	// Covering a constraint also covers every constraint whose candidates are a superset of it.
	std::vector<cover> minimal_constraints(const std::set<cover> & constraints) const {
		std::vector<cover> ordered(constraints.begin(), constraints.end());
		std::stable_sort(ordered.begin(), ordered.end(), [](const cover & a, const cover & b) {
			return a.size() < b.size();
		});
		std::vector<cover> minimal;
		std::vector<bitset> minimal_bits;
		for (const cover & candidates : ordered) {
			const bitset bits = to_bitset(candidates, rows.size());
			if (std::none_of(minimal_bits.begin(), minimal_bits.end(), [&](const bitset & other) {
				return is_subset(other, bits);
			})) {
				minimal.push_back(candidates);
				minimal_bits.push_back(bits);
			}
		}
		return minimal;
	}

	void set_constraints(const std::set<cover> & constraints) {
		support = minimal_constraints(constraints);
		coverage.assign(rows.size(), bitset((support.size() + 63) / 64));
		for (size_t p = 0; p < support.size(); p++) {
			for (unsigned int i : support[p]) {
				coverage[i][p / 64] |= uint64_t(1) << (p % 64);
			}
		}
	}

	// A cheaper row covering everything another row covers keeps the latter out of every minimum-cost cover.
	void drop_dominated_rows() {
		std::vector<bool> dominated(rows.size());
		for (size_t i = 0; i < rows.size(); i++) {
			for (size_t j = 0; j < rows.size() && !dominated[i]; j++) {
				dominated[i] = costs[j] < costs[i] && is_subset(coverage[i], coverage[j]);
			}
		}
		std::set<cover> reduced;
		for (cover candidates : support) {
			candidates.erase(std::remove_if(candidates.begin(), candidates.end(), [&](unsigned int i) {
				return dominated[i];
			}), candidates.end());
			reduced.insert(candidates);
		}
		set_constraints(reduced);
	}

	void record(cost_t spent) {
		if (minimum_only && spent < limit) {
			limit = spent;
			covers.clear();
		}
		covers.push_back(selected);
	}

	void record_supersets(size_t next, cost_t spent) {
		for (size_t i = next; i < rows.size(); i++) {
			if (excluded[i] || spent + costs[i] > limit || std::find(selected.begin(), selected.end(), i) != selected.end()) {
				continue;
			}
			selected.push_back(i);
			record(spent + costs[i]);
			record_supersets(i + 1, spent + costs[i]);
			selected.pop_back();
		}
	}

	void search(const bitset & missing, cost_t spent) {
		std::vector<cost_t> residual = costs;
		cost_t lower = spent;
		const cover * branch = nullptr;
		for (size_t p = 0; p < support.size(); p++) {
			if (!contains(missing, p)) {
				continue;
			}
			if (!branch) {
				branch = &support[p];
			}
			cost_t increase = std::numeric_limits<cost_t>::max();
			for (unsigned int i : support[p]) {
				if (!excluded[i]) {
					increase = std::min(increase, residual[i]);
				}
			}
			if (increase > limit - lower) {
				return;
			}
			lower += increase;
			for (unsigned int i : support[p]) {
				residual[i] -= increase;
			}
		}
		if (!branch) {
			record(spent);
			if (!minimum_only) {
				record_supersets(0, spent);
			}
			return;
		}
		cover choices;
		for (unsigned int i : *branch) {
			if (!excluded[i]) {
				choices.push_back(i);
			}
		}
		std::stable_sort(choices.begin(), choices.end(), [&](unsigned int a, unsigned int b) {
			return residual[a] < residual[b];
		});
		for (unsigned int i : choices) {
			if (lower + residual[i] <= limit) {
				bitset rest = missing;
				for (size_t word = 0; word < rest.size(); word++) {
					rest[word] &= ~coverage[i][word];
				}
				selected.push_back(i);
				search(rest, spent + costs[i]);
				selected.pop_back();
			}
			excluded[i] = true;
		}
		for (unsigned int i : choices) {
			excluded[i] = false;
		}
	}

public:
	cover_enumeration(const std::vector<set_cover_row> & _rows, bool _minimum_only)
		: rows(_rows), minimum_only(_minimum_only) {}

	// Returns nothing when the costs cannot be compared exactly.
	std::optional<std::vector<cover>> find(const roaring::Roaring & target, float upper_bound) {
		const std::optional<int> shift = scale_costs();
		if (!shift) {
			return std::nullopt;
		}
		if (!minimum_only) {
			limit = cost_t(std::min(double(limit), std::floor(std::ldexp(double(upper_bound), *shift))));
		}
		std::vector<cover> candidates(target.isEmpty() ? 0 : target.maximum() + 1);
		for (unsigned int i = 0; i < rows.size(); i++) {
			for (uint32_t passage : rows[i].explained & target) {
				candidates[passage].push_back(i);
			}
		}
		std::set<cover> constraints;
		for (uint32_t passage : target) {
			if (candidates[passage].empty()) {
				return covers;
			}
			constraints.insert(candidates[passage]);
		}
		set_constraints(constraints);
		if (minimum_only) {
			drop_dominated_rows();
		}
		excluded.assign(rows.size(), false);
		bitset missing((support.size() + 63) / 64);
		for (size_t p = 0; p < support.size(); p++) {
			missing[p / 64] |= uint64_t(1) << (p % 64);
		}
		search(missing, 0);
		for (cover & members : covers) {
			std::sort(members.begin(), members.end());
		}
		return covers;
	}
};

#endif
